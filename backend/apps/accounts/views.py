import logging
import random
import re
import uuid
from datetime import date, timedelta

from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core import signing
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, authentication_classes
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from apps.comments import tallies
from apps.comments.models import Comment
from apps.common.emails import queue_welcome_email
from apps.common.ratelimit import client_ip, enforce
from apps.common.rules import rate
from apps.common import turnstile
from apps.profiles.models import Profile
from apps.wallet.models import purging_ledger

from .auth import (
    bearer_token, clear_auth_cookies, decode_token, hash_code, set_auth_cookies,
)
from .models import DeviceTrust, EmailOTP, RefreshSession, User
from . import alerts, passwords, safety, switching
from .tasks import deliver_otp_email

LOCK_THRESHOLD = 3
# A cooloff, not a lockout that needs a rescue email: it expires by itself.
LOCK_MINUTES = 5
OTP_MINUTES = 10
OTP_MAX_ATTEMPTS = 5
# Two minutes between sends, at every code door: a scripted address cannot use the
# mailer as a firehose, and the wait is handed to the client as a number rather than
# guessed at by it. It is always measured against the row's own created_at and the
# server clock, so a phone whose time is set forward still waits it out.
RESEND_SECONDS = 120
# The window between proving the code and choosing the password. Long enough to
# type twice, short enough that an abandoned reset is not a standing invitation.
RESET_TICKET_SECONDS = 900
RESET_TICKET_SALT = 'accounts.reset'
# The hand-off from the Google door to the signup form. Only our own server can
# mint one — /api/auth/google/ signs it after verifying the token — so signup can
# trust the address inside it and nothing a client just typed.
SIGNUP_TICKET_SECONDS = 900
SIGNUP_TICKET_SALT = 'accounts.google-signup'
# A refresh call lives at most TIMEOUT_MS (12s on the client) in flight, so two
# tabs racing each other are this close together; anything presenting a retired
# token later than that is not the same browser finishing a request.
ROTATION_GRACE = timedelta(seconds=15)

logger = logging.getLogger(__name__)


def _email(value):
    """The one way this file reads an address off the wire.

    Signup, sign-in and unlock all have to agree on it: 'me@X.com ' from one form
    and 'me@x.com' from the next is the account that 'disappeared'.
    """
    return (value or '').strip().lower()


def _is_staff_member(user):
    if user is None:
        return False
    if user.is_staff or user.is_superuser:
        return True
    from apps.adminpanel.models import StaffAccount
    return StaffAccount.objects.filter(user=user, is_enabled=True).exists()


def _reserved_email(email):
    if not email:
        return False
    # The seat may have been written before addresses were folded to lower case,
    # so the lookup ignores case: 'Desk.Mod@X.com' and 'desk.mod@x.com' are the
    # same staff mailbox and neither one opens a member account.
    return User.objects.filter(email__iexact=email).filter(
        Q(is_staff=True) | Q(is_superuser=True) | Q(staff_account__is_enabled=True)
    ).exists()


def _device_id(request):
    return (request.data.get('device_id') or request.META.get('HTTP_X_DEVICE_ID') or '')[:80]


def _issued_device(request):
    """The id this browser will be remembered by, minted here when it arrived without one.

    A phone whose storage Safari switched off sends nothing, and with no id there is
    nothing to put on the trusted list — so every sign-in from it is a stranger's and
    the email code never ends. Naming the browser at the door instead fixes it once:
    the login response mirrors the id into a first-party cookie that outlives the
    storage, and the next visit arrives already known.
    """
    return _device_id(request) or f'web-{uuid.uuid4().hex[:24]}'


def _suspended(user):
    """The one answer every door gives a suspended account.

    It used to read `Account suspended: <whatever the seat typed>`, which is a
    note from the moderation log rather than a sentence to the person standing at
    the door. They are told what happened, what it costs them, when it ends, and
    that the sentence came from a staff account they can reply to.
    """
    reason = (user.suspend_reason or '').strip()
    ends = user.suspended_until
    until = ''
    if ends:
        if ends.year >= 9999:
            until = 'It has no end date.'
        else:
            until = f'It ends on {ends.strftime("%d %B %Y")}.'
    detail = 'Your account is suspended, so you cannot sign in.'
    if reason:
        detail += f' The reason given: {reason}.'
    if until:
        detail += f' {until}'
    detail += ' Ask the Exposing team about this from another account, or wait until it ends.'
    return Response({
        'detail': detail,
        'suspended': True,
        'suspended_until': ends,
        'permanent': bool(ends and ends.year >= 9999),
    }, status=403)


def _two_step(user):
    """New-device email codes, unless the owner turned trusted-device login off."""
    profile = getattr(user, 'profile', None)
    return bool(profile is None or profile.two_step)


def _seat_device(request, user):
    """The device id behind the refresh cookie this browser is holding right now.

    A seat ends only when its owner signs out or the console locks the account, so a
    row that is neither revoked nor expired is proof this is a browser the person
    already signed in on. It is also the only proof that outlives WebKit: Safari
    throws a week of quiet tabs out of storage, and the trusted-device id lived solely
    there, so a returning owner met an email code at their own front door while the
    HttpOnly cookie rode along untouched. What it costs is exact equivalence — a
    stolen refresh cookie already is this browser.
    """
    token = request.COOKIES.get('exposing_refresh')
    if not token:
        return ''
    try:
        payload = decode_token(token, 'refresh')
    except AuthenticationFailed:
        return ''
    if str(payload.get('sub')) != str(user.pk):
        return ''
    return RefreshSession.objects.filter(
        jti=payload.get('jti'), user=user, revoked_at__isnull=True, expires_at__gt=timezone.now(),
    ).values_list('device_id', flat=True).first() or ''


def _trusted_device(request, user, device_id):
    """Whether this browser signs in without a code, and the id to remember it by.

    Two things carry the proof: the id the client has kept since it was last trusted,
    and the seat it holds under an id the trust list already knows. When only the seat
    speaks, the fresh id the browser just minted is adopted on the way out, so losing
    storage once costs one code rather than one every visit.
    """
    if device_id and DeviceTrust.objects.filter(user=user, device_id=device_id).exists():
        return True, device_id
    seat = _seat_device(request, user)
    if seat and DeviceTrust.objects.filter(user=user, device_id=seat).exists():
        return True, device_id or seat
    return False, device_id


def _make_otp(user, purpose, device_id=''):
    EmailOTP.objects.filter(user=user, purpose=purpose, consumed_at__isnull=True).update(consumed_at=timezone.now())
    code = f'{random.SystemRandom().randint(0, 999999):06d}'
    otp = EmailOTP.objects.create(
        user=user, purpose=purpose, code_hash=hash_code(code), device_id=device_id,
        expires_at=timezone.now() + timedelta(minutes=OTP_MINUTES),
    )
    try:
        deliver_otp_email(user.email, code, purpose)
    except Exception:
        # The code is already stored, so a broker, mail provider or exhausted
        # process that is down costs an email, never a sign-in.
        logger.exception('Could not queue the %s code for %s', purpose, user.username)
    return otp, code


def _make_pending_signup(payload, device_id=''):
    """The code step of signup, before there is an account to hang it on.

    The form's payload waits on the EmailOTP row itself; the User row is only
    written when the code is proved. A person who closes the tab here leaves
    nothing behind — no address that claims to be taken, no unverified account
    a password can still reach.
    """
    EmailOTP.objects.filter(
        user__isnull=True, purpose='verify', payload__email=payload.get('email'),
        consumed_at__isnull=True,
    ).update(consumed_at=timezone.now())
    code = f'{random.SystemRandom().randint(0, 999999):06d}'
    otp = EmailOTP.objects.create(
        user=None, purpose='verify', payload=payload, code_hash=hash_code(code),
        device_id=device_id, expires_at=timezone.now() + timedelta(minutes=OTP_MINUTES),
    )
    try:
        deliver_otp_email(payload['email'], code, 'verify')
    except Exception:
        # The pending signup is stored, so a mail provider being down costs an
        # email, never the signup itself.
        logger.exception('Could not queue the verify code for pending signup %s', payload.get('email'))
    return otp, code


def _finish_pending_signup(request, otp):
    """The code was right: now, and only now, the account exists."""
    payload = otp.payload or {}
    if otp.purpose != 'verify' or payload.get('kind') != 'signup':
        return Response({'detail': 'Code expired. Request a new one.'}, status=400)
    username = payload.get('username') or ''
    email = payload.get('email') or ''
    name = (payload.get('name') or '').strip()
    if not username or not email or _reserved_email(email):
        return Response({'detail': 'This email address cannot be used.'}, status=400)
    device_id = otp.device_id or _device_id(request)
    try:
        with transaction.atomic():
            if User.objects.filter(username=username).exists():
                return Response({'detail': 'That username was taken while your code waited. '
                                           'Start signup again with another one.'}, status=400)
            if User.objects.filter(email__iexact=email).exists():
                return Response({'detail': 'An account with that email already exists.'}, status=400)
            user = User.objects.create_user(
                username=username, email=email, password=None,
                first_name=name.split()[0] if name else '', last_name=' '.join(name.split()[1:]) if name else '',
                date_of_birth=payload.get('dob') or None, country=payload.get('country') or '',
                city=payload.get('city') or '',
            )
            # The code was mailed to this address, so it arrives proved — the same
            # trust the Google ticket carries, earned here by the letter.
            user.password = payload.get('password_hash') or user.password
            user.email_verified = True
            user.save(update_fields=['password', 'email_verified'])
            Profile.objects.update_or_create(
                user=user,
                defaults={
                    'display_name': name or username,
                    'province': payload.get('province') or '',
                    'location': (payload.get('city') or '')[:120],
                },
            )
    except IntegrityError:
        if _reserved_email(email):
            message = 'This email address cannot be used.'
        elif User.objects.filter(username=username).exists():
            message = 'That username is taken.'
        else:
            message = 'An account with that email already exists.'
        return Response({'detail': message}, status=400)
    passwords.remember(user)
    _queue_welcome(user)
    return _finish_login(request, user, device_id)


def _media_key(url):
    """The MediaBlob key inside a stored media url, or '' for an outside file."""
    marker = '/media/'
    text = url or ''
    if marker not in text:
        return ''
    return text.split(marker, 1)[1].split('?', 1)[0]


def _purge_media(user):
    """Delete the pictures this account uploaded before the row that names them.

    Cascades cover every table that points at the user, but an upload's key has
    no owner column, so the urls have to be collected while the profile and the
    posts are still there. The key then has to be deleted in whichever place this
    box keeps bytes, because a file on the media volume is the same face in a table
    nobody can see it from.
    """
    from apps.common import media

    urls = []
    profile = getattr(user, 'profile', None)
    if profile:
        urls += [profile.avatar_url, profile.cover_url]
    urls += list(user.posts.values_list('media__url', flat=True))
    urls += list(user.listings.values_list('images__url', flat=True))
    keys = {_media_key(url) for url in urls}
    keys.discard('')
    media.forget(keys)


def _held(otp):
    """Seconds this address is still held for. Zero means another letter may go out.

    Only the row's own insert time and the server's now are read, which is what makes
    the wait unshortenable: the client is shown a number it cannot argue with, and a
    device clock moved to tomorrow changes nothing here.
    """
    return max(0, RESEND_SECONDS - int((timezone.now() - otp.created_at).total_seconds()))


def _last_send(user_id, purpose, email=''):
    """The newest code this door wrote, which is the one the hold runs on.

    Read by the owner and purpose rather than by the challenge the client brought back:
    a stale id from an older send would otherwise look like a free ask for a new letter.
    """
    rows = (EmailOTP.objects.filter(user__isnull=True, purpose=purpose, payload__email=email)
            if user_id is None else EmailOTP.objects.filter(user_id=user_id, purpose=purpose))
    return rows.order_by('-created_at', '-pk').first()


def _hold_refusal(otp):
    """Too soon: no letter went out, the code already on its way stays the live one,
    and the answer carries the seconds the server still holds the address for."""
    return Response({
        'detail': f'You can ask for another code in {_held(otp)} seconds.',
        'retry_in': _held(otp), **_otp_response(otp),
    }, status=429)


def _otp_response(otp):
    """What a code step answers with: which row to prove, how long it lives, and how
    long this address is held before another send is worth a letter."""
    life = int((otp.expires_at - timezone.now()).total_seconds())
    return {
        'challenge': otp.pk,
        'expires_in': max(0, min(OTP_MINUTES * 60, life)),
        'resend_in': _held(otp),
    }


def _trust_device(request, user, device_id, label=''):
    if not device_id:
        return
    # The two new columns are written here because nothing else ever kept them. A
    # trusted device used to be only its id, and a letter telling an owner that a
    # stranger is in their account cannot describe the stranger as 'web-4f2a9c11'.
    DeviceTrust.objects.update_or_create(
        user=user, device_id=device_id,
        defaults={
            'label': label[:160] or request_label(user),
            'last_ip': client_ip(request)[:60],
            'last_agent': (request.META.get('HTTP_USER_AGENT') or '')[:300],
        },
    )


def request_label(user):
    return f'{user.username} device'


def _finish_login(request, user, device_id):
    # Asked before the row below is written. Once this browser sits on the trust list
    # it is no longer a stranger, so this is the only moment the question can be put.
    stranger = alerts.unknown_device(user, device_id)
    user.failed_attempts = 0
    user.locked_until = None
    user.last_ip = client_ip(request)[:60]
    user.last_device = (device_id or '')[:80]
    user.save(update_fields=['failed_attempts', 'locked_until', 'last_ip', 'last_device'])
    _trust_device(request, user, device_id)
    if stranger:
        alerts.alert_signin(request, user, device_id)
    resp = Response({'user': {'id': user.pk, 'username': user.username, 'email': user.email}})
    return switching.remember(request, set_auth_cookies(resp, user, device_id, request=request), user, device_id)


def _queue_welcome(user):
    """The first letter, and only once the address behind the account is proved."""
    queue_welcome_email(
        user, name=user.get_full_name() or user.username, username=user.username,
    )


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def signup(request):
    rate(f'signup:{client_ip(request)}', 'spam_signup_per_hour', 3600, 3)
    refused = turnstile.gate(request)
    if refused is not None:
        return refused
    data = request.data
    username = (data.get('username') or '').strip().lower()
    email = _email(data.get('email'))
    password = data.get('password') or ''
    name = (data.get('name') or '').strip()
    if not username or not username.replace('_', '').replace('.', '').isalnum() or not 3 <= len(username) <= 30:
        message = 'Username must be 3-30 letters, numbers, dots or underscores.'
        return Response({'detail': message, 'username': [message]}, status=400)
    try:
        validate_email(email)
    except DjangoValidationError:
        message = 'Enter a valid email address.'
        return Response({'detail': message, 'email': [message]}, status=400)
    # Signup reads the same account, device and deliberate manual-IP bans as the
    # other doors. A password cooloff never closes the shared connection.
    banned = safety.blocking(request, email)
    if banned is not None:
        return safety.refuse(banned)
    if _reserved_email(email):
        message = 'This email address cannot be used.'
        return Response({'detail': message, 'email': [message]}, status=400)
    if User.objects.filter(username=username).exists():
        message = 'That username is taken.'
        return Response({'detail': message, 'username': [message]}, status=400)
    if User.objects.filter(email__iexact=email).exists():
        message = 'An account with that email already exists.'
        return Response({'detail': message, 'email': [message]}, status=400)
    # A pre-verified account is minted only from a hand-off our own server signed:
    # /api/auth/google/ verified the real token and put this ticket in the prefill.
    # The raw `google` block the client used to be allowed to send claimed any
    # address was verified, so it is simply not read any more.
    ticket = {}
    if data.get('ticket'):
        try:
            ticket = signing.loads(
                data['ticket'], salt=SIGNUP_TICKET_SALT, max_age=SIGNUP_TICKET_SECONDS)
        except signing.BadSignature:
            return Response({
                'detail': 'The Google sign-in hand-off expired. Start again with Continue with Google.',
                'email': ['The Google sign-in hand-off expired. Start again with Continue with Google.'],
            }, status=400)
        if _email(ticket.get('email')) != email:
            message = 'This email does not match the Google sign-in. Start again with Continue with Google.'
            return Response({'detail': message, 'email': [message]}, status=400)
    if not ticket:
        bad = passwords.strength(password)
        if bad:
            return Response({'detail': bad, 'password': [bad]}, status=400)
    dob = data.get('dob') or None
    country = (data.get('country') or '').strip()[:80]
    city = (data.get('city') or '').strip()[:80]
    # A campaign aimed at Kathmandu can only find its audience if the site was ever
    # told who is in Kathmandu, and this form is the one moment a member will type it.
    # An empty box is not "everywhere", it is invisible.
    if not dob or not country or not city:
        message = 'Date of birth, country and city are required.'
        return Response({
            'detail': message,
            'dob': [] if dob else ['Date of birth is required.'],
            'country': [] if country else ['Country is required.'],
            'city': [] if city else ['City is required.'],
        }, status=400)
    try:
        dob_date = date.fromisoformat(str(dob))
    except ValueError:
        message = 'Enter a valid date of birth.'
        return Response({'detail': message, 'dob': [message]}, status=400)
    device_id = _device_id(request)
    if ticket:
        # The identity provider proved the address; the form only adds what the
        # profile needs. This account is born verified and signed in.
        try:
            with transaction.atomic():
                user = User.objects.create_user(
                    username=username, email=email, password=None,
                    first_name=name.split()[0] if name else '', last_name=' '.join(name.split()[1:]) if name else '',
                    date_of_birth=dob_date, country=country, city=city,
                    provider='google',
                )
                user.email_verified = True
                user.save(update_fields=['email_verified'])
                Profile.objects.update_or_create(
                    user=user,
                    defaults={
                        'display_name': name or username,
                        'province': (data.get('province') or '').strip()[:80],
                        'location': city[:120],
                    },
                )
        except IntegrityError:
            # Two tabs, one address: the exists() checks above both said no.
            if _reserved_email(email):
                message = 'This email address cannot be used.'
            else:
                message = 'An account with that email already exists.'
            return Response({'detail': message, 'email': [message]}, status=400)
        passwords.remember(user)
        _queue_welcome(user)
        _trust_device(request, user, device_id)
        resp = Response({'user': {'id': user.pk, 'username': user.username, 'email': user.email}},
                        status=status.HTTP_201_CREATED)
        return set_auth_cookies(resp, user, device_id, request=request)
    # An emailed address is not proved yet, so no account row is written here. The
    # form's payload waits on the code: only a right code writes the account, marks
    # it verified and signs the person in. Cancelling at this step leaves nothing
    # behind — the address is not taken, and no password reaches a half-made account.
    otp, _ = _make_pending_signup({
        'kind': 'signup', 'username': username, 'email': email,
        'password_hash': make_password(password), 'name': name,
        'dob': str(dob), 'country': country, 'city': city,
        'province': (data.get('province') or '').strip()[:80],
    }, device_id)
    return Response(_otp_response(otp), status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def login(request):
    ip = client_ip(request)
    # This counter only refuses a flood from one address; the credential defence
    # is the three-try account lock below. At ten per minute a household behind
    # one router gets a brief cooldown without one person's password lock
    # closing the connection for everyone else.
    enforce(f'login-ip:{ip}', 10, 60)
    # Ahead of every read below, so a program that has not answered the question
    # never learns whether an address is a member, which is what the 401 and the 423
    # further down would otherwise tell it.
    refused = turnstile.gate(request)
    if refused is not None:
        return refused
    # Email and a password, nothing else. A handle is public, other members can
    # read it off a profile, and it is changeable — accepting it here meant two
    # different strings could reach two different rows, and the wrong-password
    # answer never says which one it tried.
    email = _email(request.data.get('email'))
    if not email:
        return Response({'detail': 'Enter your email address.'}, status=400)
    if '@' not in email:
        return Response({'detail': 'Sign in with your email address, not your username.'}, status=400)
    rate(f'login-id:{email}', 'spam_login_per_minute', 60, 10)
    password = request.data.get('password') or ''
    user = User.objects.filter(email__iexact=email).order_by('id').first()
    if not user or user.seeded or _is_staff_member(user):
        return Response({'detail': 'No account matches those credentials.'}, status=401)
    if user.is_suspended:
        return _suspended(user)
    if user.locked_until and not user.is_locked:
        # The cooloff elapsed, so the next three passwords are the owner's again.
        user.locked_until = None
        user.failed_attempts = 0
        user.save(update_fields=['locked_until', 'failed_attempts'])
    if user.is_locked:
        return Response({
            'detail': f'Too many wrong passwords. Try again in {LOCK_MINUTES} minutes.',
            'locked': True, 'locked_until': user.locked_until,
            'retry_in': int((user.locked_until - timezone.now()).total_seconds()),
        }, status=423)
    if not user.has_usable_password():
        # A Google account was created with password=None, so nothing was ever
        # hashed here. The visitor knows their Gmail password and it is the right
        # password for the wrong system — calling that "wrong" and burning one of
        # the three tries would lock the owner out of the only door that opens.
        return Response({
            'detail': 'This account was created with Google and has no password here. '
                      'Continue with Google, or set a password with Forgot password.',
            'google_only': True,
        }, status=401)
    encoded = user.password
    if not user.check_password(password):
        user.failed_attempts += 1
        # An attempt is worth as much to the owner as a success, and more: the person
        # being guessed at has no bell to read it from, because they are not signed in.
        # Only a browser this account has never met gets the letter, so the owner's own
        # typo on their own laptop stays quiet.
        alerts.alert_attempt(request, user, _issued_device(request))
        if user.failed_attempts >= LOCK_THRESHOLD:
            # The cooloff closes this account and this browser, never the public
            # address shared by a household or mobile carrier.
            minutes, until = safety.trip(request, user)
            user.save(update_fields=['failed_attempts'])
            return Response({
                'detail': f'Account locked for {minutes} minutes after {LOCK_THRESHOLD} wrong passwords.',
                'locked': True, 'locked_until': until, 'retry_in': minutes * 60, 'scope': 'email',
            }, status=423)
        user.save(update_fields=['failed_attempts'])
        return Response({
            'detail': 'Wrong password.', 'attempts_left': LOCK_THRESHOLD - user.failed_attempts,
        }, status=401)
    # The password is right, so this account's cooloff and browser ban lift.
    # A deliberate staff or manual IP ban is not lifted by a password.
    safety.lift(user.email, reasons=['lock'])
    banned = safety.blocking(request, email)
    if banned is not None:
        return safety.refuse(banned)
    if user.password != encoded:
        # The verify re-hashed at the current work factor. An upgrade nobody
        # writes down is paid for again on every later sign-in.
        user.save(update_fields=['password'])
    device_id = _issued_device(request)
    if not user.email_verified:
        # The password is right and the account is real; it was simply never
        # confirmed. Say which of the three it is, and hand back a live code with
        # the resend path, instead of letting this look like a wrong password.
        otp, _ = _make_otp(user, 'verify', device_id)
        return Response({
            'detail': 'That email address is not verified yet. We sent a new code to it.',
            'email_not_verified': True, 'email_hint': user.email, **_otp_response(otp),
        }, status=status.HTTP_403_FORBIDDEN)
    trusted, carried = _trusted_device(request, user, device_id)
    if trusted or not _two_step(user):
        return _finish_login(request, user, carried)
    otp, _ = _make_otp(user, 'login', device_id)
    return Response({
        'detail': 'New device detected. Enter the code sent to your email to continue.',
        'new_device': True, 'email_hint': user.email, **_otp_response(otp),
    }, status=status.HTTP_202_ACCEPTED)


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def otp_verify(request):
    return _verify_otp(request)


def _verify_otp(request, force_purpose=None):
    challenge = request.data.get('challenge')
    enforce(f'otp:{challenge}', 10, 600)
    otp = EmailOTP.objects.filter(pk=challenge, consumed_at__isnull=True).select_related('user').first()
    if not otp or otp.expires_at < timezone.now():
        return Response({'detail': 'Code expired. Request a new one.'}, status=400)
    if otp.user_id is not None and (otp.user.seeded or _is_staff_member(otp.user)):
        return Response({'detail': 'Code expired. Request a new one.'}, status=400)
    if force_purpose and otp.purpose != force_purpose:
        return Response({'detail': 'Wrong code type.'}, status=400)
    if otp.attempts >= OTP_MAX_ATTEMPTS:
        otp.consumed_at = timezone.now()
        otp.save(update_fields=['consumed_at'])
        return Response({'detail': 'Too many wrong codes. Request a new one.'}, status=400)
    if hash_code(str(request.data.get('code') or '')) != otp.code_hash:
        otp.attempts += 1
        otp.save(update_fields=['attempts'])
        return Response({'detail': 'Wrong code.', 'attempts_left': OTP_MAX_ATTEMPTS - otp.attempts}, status=400)
    otp.consumed_at = timezone.now()
    otp.save(update_fields=['consumed_at'])
    if otp.user_id is None:
        # A signup that never became an account: the right code is what creates it.
        return _finish_pending_signup(request, otp)
    user = otp.user
    device_id = otp.device_id or _device_id(request)
    if otp.purpose == 'delete':
        # The row goes first, then the pictures it pointed at: a cascade cannot
        # reach MediaBlob, and a blob left behind is somebody's face in a table
        # nobody can see it from.
        #
        # The threads this person spoke in belong to other accounts and stay up, so
        # each post they wrote under is told how many of its rows just went.
        under_others = list(
            Comment.objects.filter(author=user)
            .exclude(post__author=user)
            .values_list('post_id', flat=True).distinct()
        )
        _purge_media(user)
        with purging_ledger():
            user.delete()
        tallies.reconcile(under_others)
        response = Response({'detail': 'Your account and all of its data have been deleted.'})
        return clear_auth_cookies(response)
    if otp.purpose == 'unlock':
        user.failed_attempts = 0
        user.locked_until = None
        user.save(update_fields=['failed_attempts', 'locked_until'])
        # The code went to the address, which proves who owns the account — so its
        # password cooloff and browser ban open again. Staff bans survive an unlock.
        safety.lift(user.email, reasons=['lock'])
        return Response({'detail': 'Account unlocked. Sign in with your password.'})
    if otp.purpose == 'verify' and not user.email_verified:
        verified = User.objects.filter(pk=user.pk, email_verified=False).update(email_verified=True)
        user.email_verified = True
        if verified:
            _queue_welcome(user)
    return _finish_login(request, user, device_id)


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def otp_resend(request):
    challenge = request.data.get('challenge')
    otp = EmailOTP.objects.filter(pk=challenge).select_related('user').first()
    if not otp:
        return Response({'detail': 'Unknown challenge.'}, status=400)
    if otp.user_id is None:
        # A signup that never became an account has no user row to hang the resend
        # on — the letter goes to the address the pending payload holds.
        payload = otp.payload or {}
        if otp.purpose != 'verify' or payload.get('kind') != 'signup':
            return Response({'detail': 'Unknown challenge.'}, status=400)
        live = _last_send(None, otp.purpose, payload.get('email'))
        if live is not None and _held(live) > 0:
            return _hold_refusal(live)
        enforce(f"otp-resend:{payload.get('email')}", 3, 600)
        new_otp, _ = _make_pending_signup(payload, otp.device_id)
        return Response(_otp_response(new_otp))
    if otp.user.seeded:
        return Response({'detail': 'Unknown challenge.'}, status=400)
    live = _last_send(otp.user_id, otp.purpose)
    if live is not None and _held(live) > 0:
        # Held on the server clock, asked for before the send budget is touched: an
        # answer that only says "not yet" should not also spend a real resend.
        return _hold_refusal(live)
    enforce(f'otp-resend:{otp.user_id}', 3, 600)
    new_otp, _ = _make_otp(otp.user, otp.purpose, otp.device_id)
    return Response(_otp_response(new_otp))


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def refresh(request):
    enforce(f'refresh:{client_ip(request)}', 30, 60)
    token = request.COOKIES.get('exposing_refresh') or bearer_token(request)
    if not token:
        return Response({'detail': 'No refresh token.'}, status=401)
    payload = decode_token(token, 'refresh')
    session = RefreshSession.objects.filter(jti=payload['jti']).select_related('user').first()
    # A seat that is gone from the server's book is gone for this browser too, so the
    # refusal wipes the jar. Without that the dead access cookie keeps answering every
    # door - including the public ones, whose authenticator raises before the permission
    # check - and the login page loads with neither a bot check nor a Google button.
    if not session or session.expires_at < timezone.now():
        return clear_auth_cookies(Response({'detail': 'Session revoked or expired. Sign in again.'}, status=401))
    if session.revoked_at:
        # Rotation retires the row it consumed, so a second tab whose request was
        # already in flight presents the token the first tab just replaced. That
        # tab is the same browser on the same device, and signing it out would end
        # a session the user never asked to end. A lock-out or a sign-out leaves
        # no live sibling behind, so it stays fatal.
        now = timezone.now()
        if now - session.revoked_at > ROTATION_GRACE:
            return clear_auth_cookies(Response({'detail': 'Session revoked or expired. Sign in again.'}, status=401))
        session = RefreshSession.objects.filter(
            user=session.user, device_id=session.device_id, revoked_at__isnull=True,
            expires_at__gt=now, created_at__gte=session.revoked_at - ROTATION_GRACE,
        ).order_by('-created_at').first()
        if not session:
            return clear_auth_cookies(Response({'detail': 'Session revoked or expired. Sign in again.'}, status=401))
    if _is_staff_member(session.user) or session.user.seeded:
        return clear_auth_cookies(Response({'detail': 'Session revoked or expired. Sign in again.'}, status=401))
    session.revoked_at = timezone.now()
    session.save(update_fields=['revoked_at'])
    resp = Response({'refreshed': True})
    return set_auth_cookies(resp, session.user, session.device_id, request=request)


@api_view(['GET'])
@permission_classes([AllowAny])
@authentication_classes([])
def csrf(request):
    """The token a phone has to echo back, for a jar it cannot read.

    A browser lifts `exposing_csrf` out of its own cookies at the moment of every write,
    so a token rotated behind its back is never stale there. A phone holds the same jar
    with no way to look in it: it keeps the copy the last auth door handed over in its
    body, and a seat that rotated after that (a switch, a refresh whose answer was lost
    on the way) then meets its own writes with "CSRF token missing or mismatched" - which
    reads to the member as a like that does nothing and a phone that never rings.

    Nothing is revealed here that the caller is not already holding: the answer is the
    value of the cookie on this very request, and a client with no jar gets an empty one.
    """
    resp = Response({'csrf': request.COOKIES.get('exposing_csrf', '')})
    resp['Cache-Control'] = 'no-store'
    return resp


@api_view(['POST'])
@permission_classes([AllowAny])
def logout(request):
    token = request.COOKIES.get('exposing_refresh') or bearer_token(request)
    if token:
        try:
            payload = decode_token(token, 'refresh')
            session = RefreshSession.objects.filter(jti=payload['jti']).select_related('user').first()
            if session:
                if switching.keeps(request, session.user):
                    # A browser that carries the account switcher signs out of the
                    # seat in front of it, not out of the account: the person is
                    # making room for a second profile on the same machine, and
                    # every other app on the planet leaves the first one a tap
                    # away. Removing it from the switcher is what ends the seat.
                    switching.touch(request, session.user, session.device_id)
                else:
                    RefreshSession.objects.filter(jti=session.jti).update(revoked_at=timezone.now())
                    # A seat nobody may come back to: an account the switcher is not
                    # allowed to carry loses its row along with its session.
                    switching.forget(request, session.user)
        except Exception:
            pass
    return clear_auth_cookies(Response({'detail': 'Signed out.'}))


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def unlock_request(request):
    email = _email(request.data.get('email'))
    enforce(f'unlock:{email}', 3, 600)
    if not email or '@' not in email:
        return Response({'detail': 'Enter the email address you signed up with.'}, status=400)
    user = User.objects.filter(email__iexact=email).order_by('id').first()
    if not user or user.seeded:
        return Response({'detail': 'If that email exists, an unlock code is on its way.'})
    live = _last_send(user.pk, 'unlock')
    if live is not None and _held(live) > 0:
        return Response({'detail': 'Unlock code sent.', **_otp_response(live)})
    otp, _ = _make_otp(user, 'unlock')
    return Response({'detail': 'Unlock code sent.', **_otp_response(otp)})


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def unlock_confirm(request):
    return _verify_otp(request, force_purpose='unlock')


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def reset_request(request):
    """Step one of a password reset: the address, then a code to it.

    The answer is the same whether the account exists or not — a form that says
    "no such member" is a directory. What differs is only whether a letter goes out.
    """
    email = _email(request.data.get('email'))
    enforce(f'reset-ip:{client_ip(request)}', 8, 600)
    enforce(f'reset:{email}', 3, 3600)
    refused = turnstile.gate(request)
    if refused is not None:
        return refused
    if not email or '@' not in email:
        return Response({'detail': 'Enter the email address you signed up with.'}, status=400)
    # A guesser who is locked out is not handed a second door out of the mailbag.
    banned = safety.blocking(request, email)
    if banned is not None:
        return safety.refuse(banned)
    user = User.objects.filter(email__iexact=email).order_by('id').first()
    if not user or user.seeded or user.is_suspended or _is_staff_member(user):
        return Response({'detail': 'If that email has an account, a reset code is on its way.'})
    live = _last_send(user.pk, 'reset')
    if live is not None and _held(live) > 0:
        # Held, so no second letter goes out. The answer stays the neutral one and
        # carries the code already on its way, because a refusal that explains itself
        # would confirm the address has an account.
        return Response({
            'detail': 'If that email has an account, a reset code is on its way.',
            **_otp_response(live),
        })
    otp, _ = _make_otp(user, 'reset', _device_id(request))
    return Response({
        'detail': 'If that email has an account, a reset code is on its way.',
        **_otp_response(otp),
    })


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def reset_verify(request):
    """The code on its own, which buys the right to choose a password.

    Splitting the proof from the change is what lets the screen ask for one thing
    at a time, and it keeps the code out of the call that actually writes a
    password — that one carries a signed ticket instead.
    """
    challenge = request.data.get('challenge')
    enforce(f'reset-verify:{challenge}', 10, 600)
    otp = EmailOTP.objects.filter(pk=challenge, purpose='reset', consumed_at__isnull=True).select_related('user').first()
    if not otp or otp.expires_at < timezone.now() or otp.user.seeded or _is_staff_member(otp.user):
        return Response({'detail': 'Code expired. Request a new one.'}, status=400)
    if otp.attempts >= OTP_MAX_ATTEMPTS:
        otp.consumed_at = timezone.now()
        otp.save(update_fields=['consumed_at'])
        return Response({'detail': 'Too many wrong codes. Request a new one.'}, status=400)
    if hash_code(str(request.data.get('code') or '')) != otp.code_hash:
        otp.attempts += 1
        otp.save(update_fields=['attempts'])
        return Response({'detail': 'Wrong code.', 'attempts_left': OTP_MAX_ATTEMPTS - otp.attempts}, status=400)
    return Response({
        'verified': True,
        'detail': 'Code confirmed. Choose a new password.',
        'ticket': signing.dumps({'otp': otp.pk, 'user': otp.user_id}, salt=RESET_TICKET_SALT),
        'ticket_in': RESET_TICKET_SECONDS,
    })


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def reset_confirm(request):
    """Step three: the new password, spent against the ticket the code earned.

    Whoever was guessing has had the address proved against them, so the row keeps
    its history — but no session they had already opened survives this call.
    """
    challenge = request.data.get('challenge')
    email_hint = _email(request.data.get('email'))
    # Only worth an address-shaped bucket when the client names an address; an
    # anonymous key would pool every reset in the world into one limiter.
    if email_hint:
        enforce(f'reset-tries:{email_hint}', 15, 1800)
    try:
        payload = signing.loads(str(request.data.get('ticket') or ''), salt=RESET_TICKET_SALT, max_age=RESET_TICKET_SECONDS)
    except signing.BadSignature:
        payload = None
    if not payload or str(payload.get('otp')) != str(challenge):
        return Response({'detail': 'Confirm the code first.'}, status=400)
    otp = EmailOTP.objects.filter(pk=challenge, purpose='reset', consumed_at__isnull=True).select_related('user').first()
    if not otp or otp.user.seeded or _is_staff_member(otp.user):
        return Response({'detail': 'Code expired. Request a new one.'}, status=400)
    password = str(request.data.get('password') or '')
    bad = passwords.refusal(password, otp.user)
    if bad:
        # The code is not spent on a weak password: the person fixing the word
        # should not have to wait two minutes for a letter they already hold.
        return Response({'detail': bad}, status=400)
    otp.consumed_at = timezone.now()
    otp.save(update_fields=['consumed_at'])
    user = otp.user
    user.set_password(password)
    # The code arrived at the address, which is the proof the signup form asks for.
    user.email_verified = True
    user.failed_attempts = 0
    user.locked_until = None
    user.save(update_fields=['password', 'email_verified', 'failed_attempts', 'locked_until'])
    passwords.remember(user)
    safety.lift(user.email, reasons=['lock'])
    now = timezone.now()
    kicked = RefreshSession.objects.filter(user=user, revoked_at__isnull=True).update(revoked_at=now)
    return Response({
        'detail': 'Password changed. Sign in with the new one.',
        'sessions_revoked': kicked,
        'password_changed': True,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def account_delete_request(request):
    """Step one of a deletion: the word, then a code to the address on file.

    The typed word is checked here rather than in the browser so a stray POST
    cannot start the clock on somebody's account.
    """
    enforce(f'account-delete:{request.user.pk}', 5, 600)
    if str(request.data.get('confirm') or '').strip().upper() != 'DELETE':
        return Response({'detail': 'Type DELETE to confirm.'}, status=400)
    live = _last_send(request.user.pk, 'delete')
    if live is not None and _held(live) > 0:
        return _hold_refusal(live)
    otp, _ = _make_otp(request.user, 'delete')
    return Response({'detail': 'A deletion code is on its way to your email.', **_otp_response(otp)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def account_delete_confirm(request):
    return _verify_otp(request, force_purpose='delete')


GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
GOOGLE_CERTS_TTL = 3600


def _google_claims(token, client_id):
    """Verified claims from a Google ID token, or None.

    Google's keys are cached and read out of that cache rather than fetched again
    by a client library: this used to make two HTTPS calls per sign-in and the
    second had no timeout, so Google being slow was indistinguishable from the
    button doing nothing. A `kid` missing from the cache means the key rotated,
    which earns exactly one refetch.
    """
    import json
    import urllib.request

    import jwt as pyjwt
    from django.core.cache import cache
    from jwt import PyJWK

    def fetch():
        with urllib.request.urlopen(GOOGLE_CERTS_URL, timeout=5) as response:
            keys = json.load(response)
        cache.set('google-jwks', keys, GOOGLE_CERTS_TTL)
        return keys

    try:
        kid = pyjwt.get_unverified_header(token).get('kid', '')
        keys = cache.get('google-jwks') or fetch()
        jwk = next((k for k in keys.get('keys', []) if k.get('kid') == kid), None)
        if jwk is None:
            keys = fetch()
            jwk = next((k for k in keys.get('keys', []) if k.get('kid') == kid), None)
        if jwk is None:
            return None
        return pyjwt.decode(
            token, PyJWK(jwk).key, algorithms=['RS256'],
            audience=client_id, issuer='https://accounts.google.com',
        )
    except Exception:
        # A token we cannot check is a refusal, never a login. What went wrong is
        # in the log, which the visitor cannot read and the request id points at.
        logger.exception('Google token verification failed')
        return None


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def google(request):
    enforce(f'google:{client_ip(request)}', 10, 60)
    # Google's credential proves the mailbox and nothing else. A program that collects real
    # id_tokens can replay them here and the signature check says yes to every one, because
    # the token cost its owner nothing to lose. The bot answer is what puts a price on the
    # attempt itself. Asked before the token is read, so a refused press never spends the
    # verification round-trip, never reads the address and never bans a screen.
    refused = turnstile.gate(request)
    if refused is not None:
        return refused
    data = request.data
    client_id = getattr(settings, 'GOOGLE_CLIENT_ID', '')
    if not client_id:
        return Response({'detail': 'Google sign-in is not configured on this server.'}, status=503)
    claims = _google_claims(data.get('id_token') or '', client_id)
    if claims is None:
        return Response({'detail': 'Google token verification failed.'}, status=401)
    email, name, sub = _email(claims.get('email')), (claims.get('name') or '').strip(), claims.get('sub', '')
    if not email:
        # Blank would otherwise match the one row an admin left without an address.
        return Response({'detail': 'Google did not give us an email address for this account.'}, status=400)
    # Google proves who the address belongs to; it never proved that the account
    # behind it is allowed in. A locked or banned identity used to walk through here
    # and _finish_login wiped its own counter on the way.
    banned = safety.blocking(request, email)
    if banned is not None:
        return safety.refuse(banned)
    user = User.objects.filter(email__iexact=email).order_by('id').first()
    if user and (user.seeded or _is_staff_member(user)):
        return Response({'detail': 'This email address cannot be used.'}, status=400)
    device_id = _issued_device(request)
    if user:
        if user.is_suspended:
            # The identity provider proved the address and nothing else: a
            # suspended account is still suspended when it arrives through
            # Google, and it deserves to be told so in one plain sentence.
            return _suspended(user)
        if user.is_locked:
            return Response({
                'detail': 'This account is locked after too many wrong passwords. '
                          'Sign in with the right password once the cooloff ends.',
                'locked': True, 'locked_until': user.locked_until, 'scope': 'email',
                'retry_in': int((user.locked_until - timezone.now()).total_seconds()),
            }, status=423)
        if user.provider != 'google':
            user.provider = 'google'
            user.save(update_fields=['provider'])
        trusted, carried = _trusted_device(request, user, device_id)
        if trusted or not _two_step(user):
            return _finish_login(request, user, carried)
        otp, _ = _make_otp(user, 'login', device_id)
        return Response({'new_device': True, 'email_hint': email, **_otp_response(otp)}, status=202)
    return Response({
        'needs_signup': True,
        # The ticket is what lets signup create a verified account: it is signed
        # here, after the token was proved, and expires with the form it fills.
        'prefill': {
            'email': email, 'name': name, 'google_sub': sub,
            'ticket': signing.dumps({'email': email, 'name': name, 'sub': sub},
                                    salt=SIGNUP_TICKET_SALT),
        },
        'detail': 'Finish creating your account: pick a username, date of birth and country.',
    })


# The sign-in the app finishes on the relay page does not always make it home on the
# link alone: a browser can refuse the jump to the app, and the number the app holds
# can die with a process Android killed while the tab was up. Both failures end the
# same way the member described it, a finished sign-in that lands back on the login
# page. So the relay parks the same answer here for ten minutes, and the app claims
# it by the number and the device whenever the link did not arrive or did not read.
HANDOFF_SECONDS = 600

_HEX32 = re.compile(r'^[0-9a-f]{32}$')


def _clean(value, cap):
    text = value if isinstance(value, str) else ''
    return text[:cap]


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def handoff_mint(request):
    enforce(f'handoff-mint:{client_ip(request)}', 10, 60)
    data = request.data
    nonce = data.get('nonce') or ''
    device = data.get('device_id') or ''
    if not _HEX32.match(nonce) or not 8 <= len(device) <= 80:
        return Response({'detail': 'This link has no request behind it.'}, status=400)
    row = {
        'device': device[:80],
        'access': _clean(data.get('access'), 4096),
        'refresh': _clean(data.get('refresh'), 4096),
        'csrf': _clean(data.get('csrf'), 200),
        'username': _clean(data.get('username'), 150),
    }
    signup = data.get('signup')
    if isinstance(signup, dict):
        row['signup'] = {
            'email': _clean(signup.get('email'), 254),
            'name': _clean(signup.get('name'), 150),
            'ticket': _clean(signup.get('ticket'), 4096),
        }
    # Mint-once: a row nobody can overwrite is what keeps a second writer from
    # swapping the seat under a number it did not mint.
    added = cache.add(f'auth-handoff:{nonce}', row, HANDOFF_SECONDS)
    return Response({'stored': bool(added)})


@api_view(['POST'])
@permission_classes([AllowAny])
@authentication_classes([])
def handoff_claim(request):
    enforce(f'handoff-claim:{client_ip(request)}', 10, 60)
    data = request.data
    nonce = data.get('nonce') or ''
    device = data.get('device_id') or ''
    if not _HEX32.match(nonce) or not device:
        return Response({'detail': 'That sign-in link had nothing in it.'}, status=404)
    key = f'auth-handoff:{nonce}'
    row = cache.get(key)
    # One claim is one answer, and a device that does not match gets the same
    # sentence a missing row gets, so the door never says which numbers exist.
    if not row or not isinstance(row, dict) or row.get('device') != device[:80]:
        return Response({'detail': 'That sign-in link had nothing in it.'}, status=404)
    cache.delete(key)
    if row.get('signup'):
        return Response({'signup': row['signup']})
    if not row.get('access') or not row.get('refresh'):
        return Response({'detail': 'That sign-in link had nothing in it.'}, status=404)
    return Response({
        'access': row['access'], 'refresh': row['refresh'],
        'csrf': row.get('csrf') or '', 'username': row.get('username') or '',
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def me(request):
    from apps.common.sync import me_payload
    resp = Response(me_payload(request.user))
    # Every account that was already sitting in a seat when the switcher shipped
    # has a live session and no roster row, because rows used to be minted only
    # at the sign-in door - and a browser that clears its storage keeps the seat
    # while losing the cookie that named its roster. This page load is the one
    # thing every visit does, so the roster rebuilds itself here.
    return switching.remember(request, resp, request.user, _seat_device(request, request.user))