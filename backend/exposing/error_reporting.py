"""Sentry, switched on by a DSN and by nothing else.

A 500 on the hosted API leaves as one line in a log that expires, which is how a
broken console action can sit unanswered for a week while everyone calls it a
flaky site. A DSN turns that same line into a traceback carrying the request that
caused it.

This runs from ``apps.common``'s ``ready()`` rather than from the bottom of
settings.py, which is where Sentry's own older documentation puts it. Reading
``django.conf.settings`` while the settings module is still executing builds the
settings object out of whatever lines have run so far, and every process that
boots afterwards inherits that half-built copy. ``ready()`` is the first moment
the settings are finished, and every entry point passes through it: gunicorn,
Daphne, a Celery worker and ``manage.py``.
"""

import logging

# Ours on top of the SDK's own list. An OTP and a refresh token are the two strings
# this API handles that must never leave the box inside a report, and a member's
# email and phone have no business in a traceback about somebody else's bug.
SENSITIVE = frozenset({
    'password', 'password1', 'password2', 'new_password', 'old_password',
    'current_password', 'otp', 'code', 'verification_code', 'pin', 'token',
    'access', 'access_token', 'refresh', 'refresh_token', 'secret', 'sessionid',
    'csrftoken', 'email', 'phone', 'phone_number',
})

# Outside watchers probe the health route every minute, so a worker that is only
# restarting would own the issue list with reports nobody can act on.
QUIET = ('/api/health/', '/favicon.ico', '/robots.txt')

# Sent by the browser and kept by the SDK as a plain dict, so these two carry the
# same secrets the cookie jar does, in whatever casing the client used.
FILTERED_HEADERS = ('cookie', 'set-cookie', 'authorization', 'proxy-authorization', 'x-forwarded-cookie')


def _scrub(value):
    if isinstance(value, dict):
        return {
            key: ('[Filtered]' if str(key).lower() in SENSITIVE else _scrub(item))
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_scrub(item) for item in value]
    return value


def _scrub_pairs(text):
    """A form body and a query string both arrive as one undivided string."""
    out = []
    for pair in str(text).split('&'):
        name = pair.partition('=')[0]
        out.append(f'{name}=[Filtered]' if name.lower() in SENSITIVE else pair)
    return '&'.join(out)


# The request lives in two places depending on which integration produced the
# event and how far the serializer has got, and before_send runs before either has
# necessarily finished moving it. Scrubbing only event['request'] silently scrubs
# nothing at all, which is exactly what this file did until an event was opened.
def _requests(event):
    contexts = event.get('contexts') or {}
    return [
        form for form in (event.get('request'), contexts.get('request'))
        if isinstance(form, dict)
    ]


def _clean(form):
    # A cookie in a report is a live seat, and a refresh cookie stays good for 400
    # days, which is far longer than the incident this event exists to explain.
    form.pop('cookies', None)
    if 'data' in form:
        body = form['data']
        form['data'] = _scrub_pairs(body) if isinstance(body, str) else _scrub(body)
    if isinstance(form.get('query_string'), str):
        form['query_string'] = _scrub_pairs(form['query_string'])
    headers = form.get('headers')
    if isinstance(headers, dict):
        form['headers'] = {
            name: ('[Filtered]' if name.lower() in FILTERED_HEADERS else value)
            for name, value in headers.items()
        }


def _quiet(event):
    seen = ' '.join(
        [event.get('transaction') or ''] + [form.get('url') or '' for form in _requests(event)]
    )
    return any(quiet in seen for quiet in QUIET)


def before_send(event, hint):
    for form in _requests(event):
        _clean(form)
    if _quiet(event):
        return None
    user = event.get('user')
    if isinstance(user, dict):
        user.pop('email', None)
        user.pop('username', None)
    return event


def install(dsn, release='', environment='unknown'):
    """Configure the SDK once. Returns whether reporting is live."""
    if not dsn:
        return False
    import sentry_sdk
    from sentry_sdk.integrations.django import DjangoIntegration
    from sentry_sdk.integrations.logging import LoggingIntegration, ignore_logger

    sentry_sdk.init(
        dsn=dsn,
        # `event_level` has no default in this SDK version, so without it a
        # logger.exception outside a request stays a line in a log that expires.
        # The mail thread and the desk's watches are exactly that shape, and a
        # provider that refuses a letter currently dies quietly in there. The
        # breadcrumb level is what makes a report say what happened just before.
        # level=None leaves out the structured-logs stream, which this plan has no
        # destination for and would only pay transport on.
        integrations=[
            DjangoIntegration(),
            LoggingIntegration(
                level=None,
                event_level=logging.ERROR,
                breadcrumb_level=logging.INFO,
            ),
        ],
        release=release or None,
        environment=environment,
        # Nothing here asks for more than the SDK already sends. Version 3 dropped
        # both of the switches that used to worry a Django project: frame locals are
        # off with no way to turn them on, and who a request belongs to is opt-in
        # through data_collection. What it does still carry is the request body, so
        # the filtering in before_send is the part that matters.
        # Spans are what an error quota gets eaten by, and the reason for being here
        # is the failure rather than how long it took.
        traces_sample_rate=0.0,
        before_send=before_send,
    )
    # The logging integration sees the same 500 that the request signal reports,
    # because it hooks the logger rather than the middleware. A duplicate issue ages
    # worse than a missing one.
    ignore_logger('django.request')
    logging.getLogger('exposing').info('Sentry is reporting under environment %s.', environment)
    return True
