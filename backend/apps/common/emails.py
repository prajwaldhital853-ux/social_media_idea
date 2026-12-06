"""Queue the platform's branded transactional mail after the business write."""

import logging
import re
from datetime import timedelta
from datetime import timezone as utc_offset
from decimal import Decimal, InvalidOperation
from urllib.parse import urljoin

from django.conf import settings
from django.utils import timezone

from apps.common.mail import send_off_request
from apps.common.tasks import safe_link, send_branded_email, send_welcome_email

logger = logging.getLogger(__name__)

# A roster can be long, and a warning letter is no reason to spend the very quota it is
# warning about. Past ten seats the desk bell carries the news instead.
_STAFF_MAIL_MAX = 10


def _queue(task, *args):
    """Post one letter without letting the mail broker fail the business write."""
    try:
        return send_off_request(task, *args)
    except Exception:
        logger.exception('Could not queue an email for %s', args[0])
        return None


def _absolute(value):
    link = safe_link(value)
    if not link.startswith('/'):
        return link
    try:
        return urljoin(settings.SITE_URL.rstrip('/') + '/', link)
    except ValueError:
        return ''


def support_context():
    """Read the Client's contact settings before a mail thread loses the transaction."""
    values = {'email': 'contact@exposing.online', 'phone': '', 'form': ''}
    try:
        from apps.adminpanel.settings_store import get

        values.update({
            'email': str(get('contact_email') or '').strip() or values['email'],
            'phone': str(get('contact_phone') or '').strip(),
            'form': str(get('contact_form') or '').strip(),
        })
    except Exception:
        # A mailbox must still be renderable while the settings table is unavailable.
        logger.exception('Could not read the email support settings; using defaults')
    values['form'] = _absolute(values['form'])
    return values


# The box a member is told to write back to about money. It is a constant on purpose:
# the requests inbox says where the desk's own copies land, and a seat that points that
# at a personal mailbox would then print somebody's private address on every receipt.
MONEY_REPLY = 'info@exposing.online'


def money_context():
    """The support block of a letter about money, with the platform's money box as its reply address.

    A coin receipt and a campaign decision both end with "reply to this email", and a
    reply about a payment belongs at the box the Client named for that, not at whichever
    mailbox a seat last typed into a notification field. The phone and the form still come
    off the desk, because those are the platform's own and not a staff routing choice.
    """
    values = support_context()
    values['email'] = MONEY_REPLY
    return values


def mail_delivery_problem():
    """Why a letter would never leave this box, said in a sentence a seat can act on.

    A queued letter that the provider refuses dies on its own thread with a line in
    the service log, which is how a deployment ran for weeks convinced its members
    were being emailed. This reads the settings only — it never opens the provider —
    so a screen can say out loud that the mail will not go out.
    """
    from django.core import mail as django_mail

    try:
        connection = django_mail.get_connection()
    except Exception:
        return 'The mail settings on this deployment do not load, so no letter can be posted.'
    if not getattr(settings, 'CELERY_TASK_ALWAYS_EAGER', True):
        return ('Mail is handed to the Celery queue, and nothing on this deployment consumes it, '
                'so every letter is dropped without an error. Set CELERY_ALWAYS_EAGER=1, or run a '
                'worker that reads that queue.')
    name = f'{connection.__class__.__module__}.{connection.__class__.__name__}'
    if name.startswith('django.core.mail.backends.console') or name.startswith('django.core.mail.backends.locmem'):
        return ('No mail provider is configured: EMAIL_BACKEND is still Django\'s log-only backend, '
                'so the letter is written to the server log instead of sent. Set EMAIL_BACKEND to '
                'apps.common.email.EmailBackend with a RESEND_API_KEY.')
    if 'apps.common.email' in name and not (getattr(settings, 'RESEND_API_KEY', '') or '').strip():
        return 'The Resend backend is selected but RESEND_API_KEY is empty, so nothing was posted.'
    if name.startswith('django.core.mail.backends.smtp') and (getattr(settings, 'EMAIL_HOST', '') or 'localhost') == 'localhost':
        return 'SMTP is selected but EMAIL_HOST still points at localhost, so the letter has nowhere to go.'
    return ''


def queue_event_email(to, subject, heading, message, details=(), cta_label='', cta_path='',
                      footnote='', support=None):
    """Hand one finished event to the mail queue without putting its provider on the request."""
    if not to:
        return None
    try:
        logo = _absolute(getattr(settings, 'EMAIL_LOGO_URL', '') or '/exposing-icon.png')
        cta = _absolute(cta_path) if cta_label and cta_path else ''
        return send_off_request(
            send_branded_email, to, subject, heading, message, tuple(details),
            cta_label, cta, footnote, logo, support if support is not None else support_context(),
        )
    except Exception:
        logger.exception('Could not queue the %s email for %s', subject, to)
        return None


def queue_welcome_email(user, *, name='', username='', verified=True):
    """The first letter, sent once the account row and its profile exist."""
    return _queue(
        send_welcome_email, user.email, 'Welcome to Exposing', name, username,
        _absolute('/login'), verified, support_context(),
    )


# Said once at the foot of both sign-in letters. It answers the question a person
# always has about an email that names a login: whether the cure is in the letter.
LOGIN_ALERT_FOOTNOTE = (
    'No link in this letter signs anything in, and Exposing never asks for your '
    'password by email. You can switch these letters off under Settings, in the '
    'Privacy section.'
)


# Every member of this platform lives on one clock, and the server does not keep it.
# Nepal sits five hours and forty-five minutes ahead of UTC and has never moved its
# watches for summer, so a fixed offset is the whole rule — and it needs no zone
# database on the machine that sends the letter.
NEPAL = utc_offset(timedelta(hours=5, minutes=45))


def _stamp(when):
    # Named, because a sign-in alert whose time is quietly five hours off is a clue
    # nobody trusts, and "5:34" is not when anybody in Nepal signed in.
    return f"{timezone.localtime(when, NEPAL).strftime('%d %b %Y at %H:%M')} (Nepal time)"


def queue_login_alert_email(user, *, attempted, when, ip, device, model, system, browser, device_id):
    """Tell the owner a browser they have never used reached their account.

    It goes to the address on the account row and never to the one in the request, so
    somebody guessing at a login cannot have the platform mail their own invention to
    a stranger's inbox. Nothing here is asked back: the letter only says what the
    server saw, and the door it came to is the password form.
    """
    machine = f'{device} ({model})' if model else device
    details = (
        ('When', _stamp(when)),
        ('Device', machine),
        ('System', system or 'not stated'),
        ('Browser', browser or 'not stated'),
        ('IP address', ip or 'not recorded'),
        ('Browser id', device_id or 'this browser sent none'),
    )
    if attempted:
        return queue_event_email(
            user.email,
            'Someone tried to sign in to your Exposing account',
            'A wrong password was tried on your account',
            f'Somebody tried to open @{user.username} from {machine} on {_stamp(when)}. The '
            'password was wrong, so nothing was opened and your posts, messages and wallet '
            'stayed where they are.\n\n'
            'Three wrong passwords from one browser closes that account and that browser for '
            'a few minutes, so a stranger keeps being refused.\n\n'
            'If that was not you, set a new password now. Changing it signs every other '
            'browser out of this account, so an intruder loses their seat with it.',
            details=details,
            cta_label='Change my password',
            cta_path='/forgot',
            footnote=LOGIN_ALERT_FOOTNOTE,
        )
    return queue_event_email(
        user.email,
        'A new device signed in to your Exposing account',
        'Your account was opened on a device you have not used before',
        f'@{user.username} was signed in from {machine} on {_stamp(when)}. This browser had '
        'never signed in to this account before, which is why you are reading this.\n\n'
        'If that was you, nothing needs doing and you can close this letter.\n\n'
        'If it was not you, change your password now. Changing it signs every other browser '
        'out of this account, so the stranger loses their seat as soon as the new password '
        'is saved.',
        details=details,
        cta_label='Change my password',
        cta_path='/forgot',
        footnote=LOGIN_ALERT_FOOTNOTE,
    )


def queue_report_email(report):
    """Tell the addresses the Client chose in the console that a complaint arrived.

    The inbox is a setting rather than a constant because the person who reads
    reports changes without a deploy. An empty or unparseable box says nothing:
    then the console queue is the only place a report is meant to be seen, and a
    settings screen must not be able to mail a stranger's complaint to a typo.
    Every seat is posted its own letter rather than one message addressed to all
    of them, so answering a complaint does not reveal who else reads the box.
    """
    try:
        from apps.adminpanel.settings_store import get

        inboxes = _addresses(get('report_inbox'))
    except Exception:
        logger.exception('Could not read the complaints inbox setting')
        return None
    if not inboxes:
        return None
    reporter = report.reporter
    for inbox in inboxes:
        queue_event_email(
            inbox,
            'A complaint was filed on Exposing',
            'Someone reported content',
            f'@{reporter.username} reported the {report.target_type} below. It is open in the '
            'console review queue, where the decision is written.',
            details=(
                ('Reported by', f'@{reporter.username}'),
                ('Their email', reporter.email or ''),
                ('Target', f'{report.target_type} #{report.target_id}'),
                ('Reason', report.reason),
                ('Their words', report.details),
                ('Filed at', _stamp(report.created_at)),
            ),
            footnote='This address is set under Console → First-load wording, and can be changed there at any time.',
        )
    return len(inboxes)


_INBOX = re.compile(r'[^\s@,;]+@[^\s@,;]+\.[^\s@]{2,}')
_INBOX_SPLIT = re.compile(r'[,\n;]+')


def _addresses(value):
    """Every whole address one desk line names, in the order it was written.

    An inbox holds up to three seats so a complaint lands in the admin's box and the
    moderator's box at the same time. A line with a typo in the second seat still has
    to mail the first, so each piece is judged on its own rather than the line as a
    whole, and a repeat is dropped so nobody gets the same letter twice.
    """
    out = []
    for part in _INBOX_SPLIT.split(str(value or '')):
        one = part.strip().lower()
        if _INBOX.fullmatch(one) and one not in out:
            out.append(one)
    return out


def _inboxes(*keys):
    """Every address the first of these settings that names one holds.

    A request letter has one fallback, the complaints box: a deployment that told
    the platform where complaints go has already named the person who reads the
    queue, and a letter that goes nowhere because a second box was never filled is
    a silent missed payment.
    """
    try:
        from apps.adminpanel.settings_store import get

        for key in keys:
            found = _addresses(get(key))
            if found:
                return found
    except Exception:
        logger.exception('Could not read the request inbox settings')
    return []


def console_link(path):
    """A link into the console, or the member site when no console address is written."""
    try:
        from apps.adminpanel.settings_store import get

        door = str(get('console_url') or '').strip().rstrip('/')
    except Exception:
        logger.exception('Could not read the console address setting')
        door = ''
    return f'{door}{path}' if door else path


def staff_inboxes():
    """Every address the people who run this console read, in the order they are found.

    The seats with the Admin and Superadmin role, plus any superuser row that was never
    given a seat, plus the two inbox lines the desk writes under Settings. Deduplicated
    because one person is usually named in more than one of those places, and a letter
    that arrives twice reads as a system that is not watching itself.
    """
    found = []
    from django.contrib.auth import get_user_model

    def add(value):
        for one in _addresses(value):
            if one not in found:
                found.append(one)

    try:
        from apps.adminpanel.models import StaffAccount
        from apps.adminpanel.settings_store import get

        seats = StaffAccount.objects.filter(is_enabled=True).filter(
            role__in=(StaffAccount.Role.ADMIN, StaffAccount.Role.SUPERADMIN),
        ).select_related('user')
        for seat in seats:
            add(seat.user.email)
        for user in get_user_model().objects.filter(is_active=True, is_superuser=True):
            add(user.email)
        add(get('report_inbox'))
        add(get('request_inbox'))
    except Exception:
        logger.exception('Could not read the staff roster for a warning letter')
    return found[:_STAFF_MAIL_MAX]


def queue_mail_cap_email(period, sent, limit, day):
    """Say out loud that the mail plan is spent, before a member waits for a code.

    One letter per period rather than one per scan: the condition stays true until
    somebody raises the ceiling, and a warning that arrives every ten minutes is a
    warning nobody reads.
    """
    subject = f'Exposing has used its {period}ly email limit'
    for address in staff_inboxes():
        queue_event_email(
            address,
            subject,
            'The email quota is used up',
            f'Exposing has sent {sent} emails this {period}, and the plan '
            f'allows {limit}. Until the ceiling is raised or the plan is changed, the provider '
            'refuses the rest, so a member who asks for a code gets nothing.',
            details=(
                ('Allowed', f'{limit} per {period}'),
                ('Sent', str(sent)),
                ('Provider day', day),
            ),
            cta_label='Open the alerts desk',
            cta_path=console_link('/alerts'),
            footnote='This letter goes to the Admin and Superadmin seats and to the two inbox '
                     'addresses under Settings, once per period it is crossed.',
        )
    return len(staff_inboxes())


def queue_coin_request_email(coin_request):
    """Tell the desk money was ordered, while the proof is still fresh.

    A request that sits unread is a member who paid and got nothing, and the coins
    desk only gets read when somebody remembers it is there. Every seat the requests
    inbox names is told, because the one who clears a payment is not always the one
    who happens to open their mailbox first.
    """
    inboxes = _inboxes('request_inbox', 'report_inbox')
    if not inboxes:
        return None
    buyer = coin_request.user
    for inbox in inboxes:
        queue_event_email(
            inbox,
            'A coin purchase is waiting on Exposing',
            'Someone paid for coins',
            f'@{buyer.username} filed a coin purchase for {coin_request.coins} coins. It is open in '
            'the coins desk, where the payment proof is checked and the coins are credited.',
            details=(
                ('Member', f'@{buyer.username}'),
                ('Their email', buyer.email or ''),
                ('Coins asked for', f'{coin_request.coins} coins'),
                ('Amount', f'NPR {coin_request.amount}'),
                ('Paid by', 'bank transfer' if coin_request.method == 'bank' else 'QR / wallet'),
                ('Their reference', coin_request.reference or 'not given'),
                ('Payment proof', 'attached'
                 if (coin_request.screenshot_url or coin_request.pdf_url) else 'none attached'),
                ('Filed at', _stamp(coin_request.created_at)),
            ),
            cta_label='Open the coins desk',
            cta_path=console_link('/coins'),
            footnote='This address is set under Console → First-load wording, beside the complaints inbox.',
        )
    return len(inboxes)


def queue_promotion_request_email(promo):
    """The same courtesy for the reach somebody has bought with their coins."""
    inboxes = _inboxes('request_inbox', 'report_inbox')
    if not inboxes:
        return None
    owner = promo.owner
    for inbox in inboxes:
        queue_event_email(
            inbox,
            'A promotion order is waiting on Exposing',
            'Someone bought reach',
            f'@{owner.username} ordered a promotion for {promo.budget} coins. Until a seat approves '
            'it the campaign runs nowhere and the coins are not yet spent.',
            details=(
                ('Member', f'@{owner.username}'),
                ('Their email', owner.email or ''),
                ('Package', str(promo.package or 'not named')),
                ('Coins', f'{promo.budget} coins'),
                ('Promoting', f'{promo.target_type} #{promo.target_id}'),
                ('Category', promo.category or 'whole city'),
                ('Filed at', _stamp(promo.created_at)),
            ),
            cta_label='Open the promotions desk',
            cta_path=console_link('/promotions'),
            footnote='This address is set under Console → First-load wording, beside the complaints inbox.',
        )
    return len(inboxes)


def queue_staff_created_email(user, *, password, role, permissions=(), by=''):
    """Hand a new seat what it needs to walk in once: address, password, role, screens, link.

    The password travels in the letter because the console cannot show it again
    after the write closes: the row is flagged so the door refuses that password a
    second time and makes the person choose their own, which makes this letter a
    bridge rather than a place a secret is kept. The screens are spelled out by
    their own names so nobody has to discover their access by finding a locked door.
    """
    from apps.adminpanel.rbac import LABELS, ROLE_LABELS

    names = [LABELS.get(key, key) for key in permissions]
    return queue_event_email(
        user.email,
        'Your Exposing staff seat is ready',
        'You have access to the Exposing console',
        f'{by or "The platform"} gave you a {ROLE_LABELS.get(role, role)} seat on the Exposing '
        'admin console. Sign in with the address and temporary password below. The door makes you '
        'choose your own password first, then set up an authenticator, before any screen opens.',
        details=(
            ('Sign in with', user.email or ''),
            ('Your username', f'@{user.username}'),
            ('Temporary password', password),
            ('Your role', ROLE_LABELS.get(role, role)),
            ('Screens you can open', ', '.join(names) if names else 'None yet'),
        ),
        cta_label='Open the staff sign-in',
        cta_path=console_link('/login'),
        footnote='This password stops working the moment you replace it, and it is not sent out '
                 'again. If this letter reached the wrong person, tell Exposing staff rather than '
                 'signing in.',
    )


def queue_coin_decision_email(user, *, action, coins, amount, balance=None, request_id,
                              reference='', reason=''):
    """The letter that answers a coin purchase, whichever way the seat decided it."""
    try:
        paid = f'{Decimal(str(amount)):,.2f}'
    except InvalidOperation:
        paid = str(amount)
    details = [
        ('Coins asked for', f'{coins} coins'),
        ('Amount paid', f'NPR {paid}'),
        ('Purchase reference', f'#{request_id}'),
    ]
    if reference:
        details.append(('Bank reference', reference))
    if action == 'approve':
        subject = 'Your Exposing coin purchase is confirmed'
        heading = 'Coins added to your wallet'
        message = f'Your purchase of {coins} coins has been approved and credited to your Exposing wallet.'
        details.insert(2, ('Wallet balance', f'{balance} coins'))
        footnote = 'Keep this email as your purchase receipt. Contact Exposing if any detail is incorrect.'
    elif action == 'reject':
        subject = 'Your Exposing coin purchase was refused'
        heading = 'The coins were not added'
        message = f'Your purchase of {coins} coins was not approved. Reason: {reason or "not stated"}'
        footnote = 'Nothing was credited. If the reason looks wrong, reply with your bank receipt and we will look again.'
    elif action == 'paid':
        subject = 'Your Exposing refund was approved'
        heading = 'Your refund was approved'
        message = (f'The refund on your {coins} coin purchase was approved and the coins were taken back off your '
                   f'wallet. The money is transferred to the payment details you sent with the request.')
        details.insert(2, ('Wallet balance', f'{balance} coins'))
        footnote = 'Refunds are paid by hand by the Exposing desk and can take a working day to reach your account. ' \
                   'Reply to this email with your reference if the money has not arrived.'
    elif action == 'refused':
        subject = 'Your Exposing refund request was refused'
        heading = 'The refund was not approved'
        message = (f'The desk looked at your refund request on the {coins} coin purchase and turned it down. '
                   f'Reason: {reason or "not stated"}')
        details.insert(2, ('Wallet balance', f'{balance} coins'))
        footnote = 'The coins stayed in your wallet and are spendable again. If you have proof that changes this, ' \
                   'reply to this email with it attached.'
    else:
        subject = 'Exposing needs a better payment proof'
        heading = 'One more look at your receipt'
        message = f'The platform needs more proof before the {coins} coins can be credited. What is needed: {reason}'
        footnote = 'Your request stays open. Upload the new picture from the wallet screen.'
    return queue_event_email(
        user.email, subject, heading, message,
        details=details,
        cta_label='Open your wallet',
        cta_path='/wallet',
        footnote=footnote,
        support=money_context(),
    )


def queue_refund_request_email(coin_request, *, locked=None):
    """Acknowledge a refund the moment it is filed, in three short paragraphs.

    The wallet screen can only say the ask was received, so the letter carries the
    wait and the rules. It is read on a phone between other things: a numbered
    process and a page of conditions land as a document nobody opens, so the body
    says what happens and when, the table says which purchase, and the rules stay
    to the six that can actually change what the member does next.
    """
    user = coin_request.user
    try:
        paid = f'{Decimal(str(coin_request.amount)):,.2f}'
    except InvalidOperation:
        paid = str(coin_request.amount)
    filed = coin_request.refund_requested_at or timezone.now()
    details = [
        ('Purchase', f'#{coin_request.pk}'),
        ('Coins', f'{coin_request.coins} coins'),
        ('Amount paid', f'NPR {paid}'),
        ('Paid by', 'bank transfer' if coin_request.method == 'bank' else 'QR / wallet'),
        ('Coins locked', f'{locked} coins' if locked else ''),
        ('Filed at', _stamp(filed)),
    ]
    message = (
        f'Purchase #{coin_request.pk} is with the coins desk. The {coin_request.coins} coins it bought are '
        'locked until the desk answers, so they cannot be spent or put into a promotion.\n'
        '\n'
        'Requests are settled in the order they arrive. It may take up to 3 business days to handle yours, '
        'and a weekend or a holiday does not count towards that.\n'
        '\n'
        'If the refund is approved, the coins come off your wallet and the money is sent by hand to the '
        'details you gave. That transfer can take one more working day. Either way the answer reaches you '
        'here and in your Exposing notifications.'
    )
    footnote = (
        'The refund rules, short:\n'
        '- Only an approved purchase can be refunded.\n'
        '- If even one coin of that batch was spent, the purchase can no longer be refunded.\n'
        '- The whole purchase or nothing. There is no partial refund.\n'
        '- One open refund per account, and none while a promotion request is pending.\n'
        '- Locked coins are released the moment the desk answers, whichever way it goes.\n'
        '- A paid refund is not asked twice. A refused ask closes that purchase for good.\n'
        '\n'
        'Something wrong above, or 3 business days gone with no answer? Reply to this email.'
    )
    return queue_event_email(
        user.email,
        'Your Exposing refund request is being reviewed',
        'Your refund request is with the desk',
        message,
        details=details,
        cta_label='Open your wallet',
        cta_path='/wallet/requests',
        footnote=footnote,
        support=money_context(),
    )
