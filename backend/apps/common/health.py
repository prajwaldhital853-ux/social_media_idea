"""What the app can say about itself before anyone signs in.

Two questions this answers, both of which cost a day each to ask by hand: is the
server asleep (so a stuck spinner is a cold start and not a bug), and which
database is it actually talking to (so an account that vanished can be placed).
"""

from django.conf import settings
from django.core.cache import caches
from django.db import connection
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


def _database():
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
        conf = settings.DATABASES['default']
        return {
            'ok': True,
            # 'sqlite' here on a deployed box means the accounts live on the
            # disposable filesystem, which is the disappearance nobody could see.
            'engine': conf['ENGINE'].rsplit('.', 1)[-1],
            'name': str(conf.get('NAME') or ''),
        }
    except Exception as exc:
        return {'ok': False, 'error': type(exc).__name__}


def _cache():
    try:
        backend = caches['default']
        backend.set('exposing:health', 'ping', 5)
        ok = backend.get('exposing:health') == 'ping'
        # LocMem answers per process, so a deploy or a second worker silently
        # resets every rate limit and every cached token bucket. Worth seeing.
        return {'ok': ok, 'backend': backend.__class__.__name__.replace('Cache', '')}
    except Exception as exc:
        return {'ok': False, 'backend': 'unknown', 'error': type(exc).__name__}


def _writable(path):
    import os
    return os.path.isdir(path) and os.access(path, os.W_OK)


# The hosts that are allowed the full answer: the names a probe can reach this process
# under without going through a public door. Anything else arrives with a public
# hostname in front of it, and a stranger with that hostname is exactly who the body's
# engine, backend and debug rows were never for.
INTERNAL_HOSTS = {'localhost', '127.0.0.1', 'api', 'testserver'}


def _internal(request):
    # X-Forwarded-Proto https is written by this deployment's own proxy and is
    # overwritten, never appended, so a request carrying it came through a public
    # door however the Host header reads.
    if request.headers.get('X-Forwarded-Proto') == 'https':
        return False
    host = (request.get_host() or '').split(':')[0].lower()
    return host in INTERNAL_HOSTS


def probe():
    database, cache = _database(), _cache()
    # The last segment is 'EmailBackend' for every backend there is; the one
    # before it is the only half that says where the mail goes.
    backend = settings.EMAIL_BACKEND.split('backends.', 1)[-1]
    return {
        'status': 'ok' if database['ok'] and cache['ok'] else 'degraded',
        'time': timezone.now().isoformat(),
        'database': database,
        'cache': cache,
        'email': {
            'backend': backend,
            # Console and locmem are sinks: nothing reaches a member. This
            # deployment's provider is the Resend backend, which posts over 443
            # because Render closes SMTP, so an smtp-shaped name was never the
            # test — and it told every reader that live mail was going nowhere.
            'delivered': not backend.startswith(('console.', 'locmem.', 'filebased.')),
            'timeout_seconds': settings.EMAIL_TIMEOUT,
        },
        'worker': {'eager': bool(settings.CELERY_TASK_ALWAYS_EAGER)},
        'media': {'writable': _writable(str(settings.MEDIA_ROOT))},
        'debug': bool(settings.DEBUG),
    }


@api_view(['GET'])
@permission_classes([AllowAny])
@authentication_classes([])
@throttle_classes([])
def health(request):
    """Cheap, unauthenticated, never throttled — a client retries this to decide
    whether the API is waking up or actually broken.

    The full body names the database, the cache, the mailer and whether debug is
    on, which is a map of the inside of the box and belongs to the probes that
    hold it: the container's own watches, which reach this view on the network's
    internal names. A request through a public door gets the one word a stranger
    needs, so the stack layout stops being published to whoever asked.
    """
    if _internal(request):
        return Response(probe())
    return Response({
        'status': 'ok' if _database()['ok'] else 'degraded',
        'time': timezone.now().isoformat(),
    })


@api_view(['GET', 'HEAD'])
@permission_classes([AllowAny])
@authentication_classes([])
@throttle_classes([])
def ping(request):
    """The cheapest possible yes: no cache write, no disk, no degraded probe.

    Two things ask only whether a process is listening and ask it repeatedly — a
    keep-alive cron holding a sleeping instance awake, and the browser polling
    while it waits out a cold start. Neither should put a load on the database
    just to hear a voice, and a cron that trips over a degraded probe would fall
    silent and let the instance sleep anyway, so this answers 200 unconditionally.

    The campaign clock used to ride along here until every healthcheck poll paid
    a Postgres socket for it; it lives on beat now and ping touches nothing.
    """
    return Response({'status': 'ok'})
