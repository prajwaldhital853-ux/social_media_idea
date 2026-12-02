import hashlib
import uuid
from datetime import timedelta

import jwt
from django.conf import settings
from django.utils import timezone
from rest_framework.authentication import BaseAuthentication
from rest_framework.exceptions import AuthenticationFailed

from .models import User

# How long one access cookie is honoured before the browser trades its refresh seat for
# a new one. A short number is paid for by whoever comes back from lunch: a lapsed cookie
# answers the first read after a quiet tab with a 401, then a refresh, then a replay of
# every call the wake fired at once, which is the six-second button. Revocation does not
# ride on this number, because `CookieJWTAuthentication` reads the account from the
# database on every request and a suspended member stops being anybody on the next call.
ACCESS_TTL = timedelta(hours=6)
# A seat is ended by the person sitting in it, or by an admin locking the
# account — never by a clock. Every refresh hands out a token this long again,
# so a browser that is used at all rolls itself forward indefinitely; the number
# only decides how long an abandoned one may be replayed, and it is the longest
# lifetime browsers reliably keep a cookie for.
REFRESH_TTL = timedelta(days=400)
ALGORITHM = 'HS256'


def _encode(payload, ttl):
    now = timezone.now()
    body = {**payload, 'iat': int(now.timestamp()), 'exp': int((now + ttl).timestamp()), 'jti': uuid.uuid4().hex}
    return jwt.encode(body, settings.SECRET_KEY, algorithm=ALGORITHM), body


def issue_access(user, ttl=ACCESS_TTL):
    token, _ = _encode({'sub': str(user.pk), 'username': user.username, 'type': 'access'}, ttl)
    return token


def issue_refresh(user, device_id=''):
    from .models import RefreshSession
    token, body = _encode({'sub': str(user.pk), 'type': 'refresh', 'device': device_id}, REFRESH_TTL)
    RefreshSession.objects.create(
        user=user, jti=body['jti'], device_id=device_id,
        expires_at=timezone.now() + REFRESH_TTL,
    )
    return token


def decode_token(token, expected_type):
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise AuthenticationFailed('Token expired.')
    except jwt.InvalidTokenError:
        raise AuthenticationFailed('Invalid token.')
    if payload.get('type') != expected_type:
        raise AuthenticationFailed('Wrong token type.')
    return payload


def hash_code(code):
    return hashlib.sha256(f'{settings.SECRET_KEY}:{code}'.encode()).hexdigest()


def bearer_token(request):
    """The token an app carries in its header instead of a browser's cookie jar."""
    scheme, _, value = str(request.META.get('HTTP_AUTHORIZATION', '')).partition(' ')
    return value.strip() if scheme.lower() == 'bearer' else ''


def set_auth_cookies(response, user, device_id='', access_ttl=None, request=None):
    # Render and Vercel both speak https to the browser, so the cookies have to
    # carry Secure; local dev runs DEBUG=1 over http and must keep working.
    secure = not settings.DEBUG
    access = issue_access(user, access_ttl or ACCESS_TTL)
    refresh = issue_refresh(user, device_id)
    # The console hands its seat a cookie as long as the seat itself: it has no refresh
    # dance of its own, so an access cookie that lapses reads to the person sitting at it
    # as being signed out mid-task.
    response.set_cookie(
        'exposing_access', access,
        max_age=int((access_ttl or ACCESS_TTL).total_seconds()),
        httponly=True, samesite='Lax', path='/', secure=secure,
    )
    response.set_cookie(
        'exposing_refresh', refresh,
        max_age=int(REFRESH_TTL.total_seconds()), httponly=True, samesite='Lax', path='/api/auth', secure=secure,
    )
    csrf = uuid.uuid4().hex
    response.set_cookie(
        'exposing_csrf', csrf,
        max_age=int(REFRESH_TTL.total_seconds()), httponly=False, samesite='Lax', path='/', secure=secure,
    )
    if device_id:
        # The readable mirror of the id the browser keeps in localStorage. WebKit
        # evicts that storage after a week of quiet and takes the id with it, which
        # turned every returning owner into a new device; a cookie the server set
        # lives exactly as long as the seat it belongs to.
        response.set_cookie(
            'exposing_device', device_id,
            max_age=int(REFRESH_TTL.total_seconds()), httponly=False, samesite='Lax', path='/', secure=secure,
        )
    # A native shell holds this same cookie jar but cannot read it, so the value
    # it must echo in X-CSRF-Token also travels in the body. The website ignores
    # the extra key.
    if isinstance(getattr(response, 'data', None), dict):
        response.data['csrf'] = csrf
        # A phone reads the jar even less reliably than it holds it, so an app that
        # announces itself with X-Token-Session also gets the seat as a header value
        # it can keep in its own storage. No browser sends that header, so a token
        # anybody could steal from a page never appears in a page-readable body.
        if request is not None and request.META.get('HTTP_X_TOKEN_SESSION') == '1':
            response.data['access'] = access
            response.data['refresh'] = refresh
    return response


def clear_auth_cookies(response):
    response.delete_cookie('exposing_access', path='/')
    response.delete_cookie('exposing_refresh', path='/api/auth')
    response.delete_cookie('exposing_csrf', path='/')
    # Django cannot carry two cookies of one name on two paths in one response,
    # so the roster key lives under the name it was written with. It is not an
    # auth cookie: the account switcher of a shared browser is meant to outlive
    # signing out of one of the accounts it holds.
    response.delete_cookie('exposing_saved', path='/api/auth/saved')
    return response


def _holds_a_seat(user):
    """Anybody the console signs in: the staff flag, the superuser crown, or a live seat."""
    if user.is_staff or user.is_superuser:
        return True
    from apps.adminpanel.models import StaffAccount
    return StaffAccount.objects.filter(user=user, is_enabled=True).exists()


class CookieJWTAuthentication(BaseAuthentication):
    # The console hands its seat this very cookie (`set_auth_cookies` in
    # `_grant`), so the staff check cannot be a refusal here: it would lock every
    # desk in the admin panel the moment it was written. The console's own doors
    # are the `api/admin/` ones, and a seat is read as a member nowhere else.
    CONSOLE_PREFIX = '/api/admin/'

    def authenticate_header(self, request):
        return 'Cookie'

    def authenticate(self, request):
        # The cookie is how a browser sits; a phone app that could not keep one
        # hands over the same token in its header. Both are the identical
        # short-lived access token, checked the same way below.
        token = request.COOKIES.get('exposing_access') or bearer_token(request)
        if not token:
            return None
        payload = decode_token(token, 'access')
        user = User.objects.filter(pk=int(payload['sub']), is_active=True, seeded=False).first()
        if not user:
            raise AuthenticationFailed('Account no longer active.')
        if user.is_suspended:
            raise AuthenticationFailed('Account suspended.')
        if not request.path.startswith(self.CONSOLE_PREFIX) and _holds_a_seat(user):
            # No identity at all on the member surface: an authenticated door
            # would answer 401 with a sentence about credentials, and the person
            # at it has just proved their credentials. The door stays anonymous.
            return None
        return user, payload