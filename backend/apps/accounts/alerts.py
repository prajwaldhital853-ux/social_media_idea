"""The letters that say a browser nobody knows came to an account.

Two moments are worth telling the owner about, and they are not the same event. A
sign-in that succeeded on an unseen browser means somebody is already inside, and the
only person who can read that notice is the owner's own inbox: whoever is in the account
can see the in-app bell. A wrong password on a browser this account has never met is an
attempt, and the answer is the same letter with the truth of it at the top.

The staff door is not here on purpose. A console seat signs in on a machine the platform
owns, under an id like 'admin:desk', and a letter for each of those would bury the
member ones.
"""

import logging

from django.core.cache import cache
from django.utils import timezone

from apps.common.agents import describe
from apps.common.emails import queue_login_alert_email
from apps.common.ratelimit import client_ip

from .models import DeviceTrust

logger = logging.getLogger(__name__)

# One attempt letter per account and connection for this long. A script can put a
# hundred wrong passwords on one account in a minute, and a hundred letters is not a
# warning, it is the attack handed back to the victim as a mailbomb.
ATTEMPT_HOLD_SECONDS = 1800


def unknown_device(user, device_id):
    """Whether this browser has never signed in on this account, and the account has.

    The first browser an account ever stands on is the one its owner signed up with, so
    a brand new member is not mailed about their own laptop on the same day as the
    welcome letter. That is the rule that keeps this alert worth reading.
    """
    if not device_id:
        return False
    rows = DeviceTrust.objects.filter(user=user)
    if rows.filter(device_id=device_id).exists():
        return False
    return rows.exclude(device_id=device_id).exists()


def _mailed(user):
    """The owner's switch, and the only address this letter may go to."""
    if not (user.email or '').strip():
        return False
    profile = getattr(user, 'profile', None)
    return bool(getattr(profile, 'notify_login_email', True))


def _send(request, user, device_id, *, attempted):
    if not _mailed(user):
        return
    try:
        said = describe(request.META.get('HTTP_USER_AGENT', ''))
        queue_login_alert_email(
            user, attempted=attempted, when=timezone.now(), ip=client_ip(request),
            device_id=device_id, **said,
        )
    except Exception:
        # A sign-in is never refused because a letter could not be prepared, and a
        # broken letter must not look like a broken login.
        logger.exception('Could not queue the sign-in alert for %s', user.username)


def alert_signin(request, user, device_id):
    """Call after the trust row exists, so the letter is off the request's clock."""
    _send(request, user, device_id, attempted=False)


def alert_attempt(request, user, device_id):
    """A wrong password, and only from a browser this account has never met.

    An owner mistyping on their own laptop gets nothing, because an alert that fires on
    the owner's own mistakes is an alert they stop reading. The dedupe is keyed on the
    account and the connection rather than the device: a script mints a fresh device id
    per request, and a key it can vary at will is a key that mails a hundred letters.
    """
    if not unknown_device(user, device_id):
        return
    key = f'login-alert:{user.pk}:{client_ip(request)}'
    try:
        if not cache.add(key, 1, ATTEMPT_HOLD_SECONDS):
            return
    except Exception:
        # No cache backend says nothing about whether a letter was already sent, and a
        # person whose Redis is down is owed the warning rather than the silence.
        logger.exception('Could not read the sign-in alert counter')
    _send(request, user, device_id, attempted=True)
