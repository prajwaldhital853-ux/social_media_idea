"""The bot check that stands in front of the credential doors.

Turnstile answers one question -- is the thing typing this password a program -- and
it has to be answered before the password is read, because the expensive part of a
credential-stuffing flood is the 0.7 second hash behind every wrong guess. A request
that never passes here never reaches `check_password`, never writes a failed attempt,
and never mails the owner an alert.

Two switches, not one. Checking a token that arrived is free of consequences;
demanding a token strands every client that cannot produce one, and an installed phone
app is updated by its owner, not by a deploy. So a deployment can start answering the
question today (`TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`) and start refusing
requests that dodge it later (`TURNSTILE_STRICT=1`).
"""

import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from rest_framework.response import Response

logger = logging.getLogger(__name__)

VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
# Cloudflare answers in well under a second; the ceiling is for the request that
# hangs, which is the one that would otherwise hold a worker for its whole timeout.
VERIFY_TIMEOUT = 4.0

MISSING = 'Complete the bot check before continuing.'
REFUSED = 'The bot check did not pass. Try again.'

# Cloudflare's own names for why it said no. `internal-error` is theirs, not the
# visitor's, and refusing a person for it would take the door off its hinges during
# somebody else's outage.
INFRASTRUCTURE = ('internal-error', 'invalid-input-secret', 'bad-request')


def configured():
    """Both halves present. A box with only the public key shows a widget nobody
    can pass, so it is treated as not switched on at all."""
    return bool(settings.TURNSTILE_SITE_KEY and settings.TURNSTILE_SECRET_KEY)


def demanded():
    """Whether a request without a token is turned away.

    Without the keys there is nothing to check against, so the demand goes off with
    them rather than locking every sign-in out of the site.
    """
    return configured() and bool(settings.TURNSTILE_STRICT)


def site_key():
    return settings.TURNSTILE_SITE_KEY if configured() else ''


def verify(token, ip=''):
    """Ask Cloudflare. Returns (passed, reason) with reason one of
    'ok', 'missing', 'refused', 'unchecked'.

    'unchecked' is the answer when the service could not be reached or said it was
    having a bad minute. The caller lets those through: a flood defence that takes
    the front door with it when it fails is worse than the flood, and the throttles,
    the three-try account lock and the ban ladder are all still behind this check.
    """
    token = (token or '').strip()
    if not token:
        return False, 'missing'
    if not configured():
        return True, 'unchecked'
    body = urllib.parse.urlencode({
        'secret': settings.TURNSTILE_SECRET_KEY,
        'response': token,
        'remoteip': ip or '',
    }).encode('utf-8')
    request = urllib.request.Request(
        VERIFY_URL,
        data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded',
                 'Accept': 'application/json',
                 'User-Agent': 'exposing-bot-check/1.0'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(request, timeout=VERIFY_TIMEOUT) as reply:
            row = json.loads(reply.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as err:
        # 4xx from siteverify still carries the error-codes body, but reading it
        # here would mean trusting a payload from a request that just failed.
        logger.warning('turnstile: the check service answered %s', err.code)
        return True, 'unchecked'
    except Exception:
        logger.exception('turnstile: the check service could not be reached')
        return True, 'unchecked'
    codes = [str(code) for code in (row.get('error-codes') or [])]
    if row.get('success'):
        return True, 'ok'
    if not codes or any(code in INFRASTRUCTURE for code in codes):
        # No reason given is not a verdict either. An answer that does not say why
        # it said no is treated the same as a shrug from their side.
        logger.warning('turnstile: refused for an infrastructure reason (%s)',
                       ','.join(codes) or 'no reason given')
        return True, 'unchecked'
    logger.info('turnstile: refused a request (%s)', ','.join(codes) or 'no reason given')
    return False, 'refused'


def gate(request, demand=False):
    """The refusal a credential door hands back, or None when it may carry on.

    Reads the token from the body itself so a door adds one line and cannot forget
    the argument. Call it before anything reads a password: the value of this check
    is the work it stops the server from doing.

    `demand` overrides TURNSTILE_STRICT for a door whose client ships with the
    server, where no stale copy can be stranded by asking for the token.
    """
    if not configured():
        return None
    token = ''
    data = getattr(request, 'data', None)
    if isinstance(data, dict):
        token = data.get('cf_token') or ''
    passed, reason = verify(token, _ip(request))
    if passed:
        return None
    if reason == 'missing' and not (demand or demanded()):
        # A client that predates the check, most likely an installed app nobody has
        # updated yet. Its requests carry no token, and saying "complete the bot
        # check" to a screen with no widget would be a lockout with an apology.
        return None
    return Response({'detail': MISSING if reason == 'missing' else REFUSED}, status=400)


def _ip(request):
    from .ratelimit import client_ip
    try:
        return client_ip(request)
    except Exception:
        return ''
