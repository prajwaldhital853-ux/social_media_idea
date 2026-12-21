"""Django settings for the Exposing backend."""

import os
from pathlib import Path
from urllib.parse import unquote, urlparse

BASE_DIR = Path(__file__).resolve().parent.parent


def _env_list(name, default=''):
    # `or`, not a default argument: Render stores a key left blank in the UI as
    # an empty string, and an empty ALLOWED_HOSTS answers 400 DisallowedHost to
    # every request once DEBUG is off.
    raw = os.environ.get(name) or default
    return [item.strip() for item in raw.split(',') if item.strip()]


def _database():
    """Either a Render/Heroku style DATABASE_URL or the local POSTGRES_* pieces.

    The URL wins because hosted platforms hand out one connection string and
    rotate its password for you; splitting it into five variables would only
    invite a stale credential.
    """
    # Sockets are opened per request without this, and the handshake plus the
    # backend startup is a measurable part of every door's idle cost. It stays off
    # by default: a hosted pooler sits between us and Postgres there, and a
    # pooled connection kept idle by Django is one the pooler cannot hand out.
    keepalive = {
        'CONN_MAX_AGE': int(os.environ.get('DJANGO_CONN_MAX_AGE') or '0'),
        'CONN_HEALTH_CHECKS': (os.environ.get('DJANGO_CONN_HEALTH_CHECKS') or '0') == '1',
    }
    url = os.environ.get('DATABASE_URL', '').strip()
    if url:
        parsed = urlparse(url.replace('postgres://', 'postgresql://', 1))
        return {
            'ENGINE': 'django.db.backends.postgresql',
            'NAME': unquote(parsed.path.lstrip('/')),
            'USER': unquote(parsed.username or ''),
            'PASSWORD': unquote(parsed.password or ''),
            'HOST': parsed.hostname or '',
            'PORT': str(parsed.port or 5432),
            # Render proxies Postgres through pgbouncer, which rejects the
            # server-side cursors Django would otherwise open.
            'OPTIONS': {'connect_timeout': 10},
            'DISABLE_SERVER_SIDE_CURSORS': True,
            **keepalive,
        }
    return {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.environ.get('POSTGRES_DB', 'exposing'),
        'USER': os.environ.get('POSTGRES_USER', 'postgres'),
        'PASSWORD': os.environ.get('POSTGRES_PASSWORD', ''),
        'HOST': os.environ.get('POSTGRES_HOST', '127.0.0.1'),
        'PORT': os.environ.get('POSTGRES_PORT', '5434'),
        # The same switch the URL branch always carries: behind a transaction-pooling
        # pgbouncer the ORM must not open server-side cursors. The deployment turns it
        # on alongside POSTGRES_HOST pointing at the pooler.
        'DISABLE_SERVER_SIDE_CURSORS': (os.environ.get('DJANGO_DISABLE_SERVER_SIDE_CURSORS') or '0') == '1',
        **keepalive,
    }


SECRET_KEY = os.environ.get('DJANGO_SECRET_KEY') or 'django-insecure-dev-only-change-me'
DEBUG = os.environ.get('DJANGO_DEBUG', '1') == '1'
# The deployed host is handed out by Render only after the service exists, so
# the wildcard is the default rather than something every deploy must remember.
# Django's host matcher wants the leading-dot form; "*.onrender.com" matches nothing.
ALLOWED_HOSTS = _env_list('DJANGO_ALLOWED_HOSTS', 'localhost,127.0.0.1,.onrender.com')

INSTALLED_APPS = [
    # Daphne's runserver speaks both HTTP and WebSocket, so it must replace
    # Django's own dev server — hence first in the list.
    'daphne',
    'channels',
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'rest_framework.authtoken',
    'corsheaders',
    'apps.common',
    'apps.accounts',
    'apps.profiles',
    'apps.posts',
    'apps.comments',
    'apps.reactions',
    'apps.saved',
    'apps.marketplace',
    'apps.wallet',
    'apps.notifications',
    'apps.follows',
    'apps.messages',
    'apps.moderation',
    'apps.promotions',
    'apps.adminpanel',
]

MIDDLEWARE = [
    # First so the id is already stamped when a later middleware short-circuits a
    # request with a 403 or a 400.
    'apps.common.middleware.RequestIdMiddleware',
    'apps.common.middleware.ApiSlashMiddleware',
    'django.middleware.security.SecurityMiddleware',
    # Hosted platforms give the app one port and no web server, so Django has to
    # serve its own admin statics.
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'apps.common.security.SecurityHeadersMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'exposing.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'exposing.wsgi.application'
ASGI_APPLICATION = 'exposing.asgi.application'

# Redis is decided here rather than next to CACHES because the channel layer
# below needs the same answer. The probe runs once, at import: a process that
# chose the in-memory layer keeps it until it restarts.
REDIS_URL = os.environ.get('REDIS_URL') or 'redis://127.0.0.1:6379/0'


def _redis_up():
    import socket
    try:
        rest = REDIS_URL.split('://', 1)[1]
        netloc = rest.split('/', 1)[0]
        # A managed Redis hands out a URL with credentials in it, and only the
        # host and port mean anything to a socket.
        if '@' in netloc:
            netloc = netloc.rsplit('@', 1)[1]
        host, _, port = netloc.partition(':')
        with socket.create_connection((host, int(port or 6379)), timeout=0.3):
            return True
    except (OSError, IndexError, ValueError):
        return False


REDIS_AVAILABLE = _redis_up()
# On our own server a Redis that is not there has to be a refusal, not a quiet
# fall back to process memory. The channel layer, the throttle counters, the
# presence map and the per-user stream leases all stop being shared the moment it
# is missing, and a platform that drops messages while answering health checks is
# a worse failure than one that does not start. Hosted platforms leave this
# unset, which keeps the single-process behaviour they have always had.
REDIS_REQUIRED = (os.environ.get('EXPOSING_REDIS_REQUIRED') or '0') == '1'
if REDIS_REQUIRED and not REDIS_AVAILABLE:
    raise RuntimeError(f'EXPOSING_REDIS_REQUIRED is set, but no Redis answered at {REDIS_URL}.')
REDIS_ON = REDIS_REQUIRED or REDIS_AVAILABLE

# One process, one copy of the layer: enough for DM threads and typing, and it is
# what a hosted instance with no Redis still has to use. With more than one
# worker, group_send reaches only the process holding the socket unless this is
# the Redis layer, so roughly one message in N arrives.
if REDIS_ON:
    CHANNEL_LAYERS = {
        'default': {
            'BACKEND': 'channels_redis.core.RedisChannelLayer',
            'CONFIG': {
                'hosts': [REDIS_URL],
                # A burst to one group (a large account's bell row, a comment on a
                # crowded post) is dropped past the capacity, so it is set well
                # above the default 100; expiry keeps a stalled reader from
                # holding that memory.
                'capacity': int(os.environ.get('EXPOSING_CHANNEL_CAPACITY') or '500'),
                'expiry': int(os.environ.get('EXPOSING_CHANNEL_EXPIRY') or '120'),
            },
        },
    }
else:
    CHANNEL_LAYERS = {'default': {'BACKEND': 'channels.layers.InMemoryChannelLayer'}}

# A browser always sends Origin on a WebSocket handshake; anything not on this
# list is rejected before auth even runs.
WS_ORIGINS = _env_list('DJANGO_WS_ORIGINS', 'http://localhost:3000,http://127.0.0.1:3000')

# Realtime budgets: per-user concurrent sockets/streams and SSE pacing. Kept as
# settings so tests can tighten time without patching module globals.
SSE_INTERVAL = float(os.environ.get('EXPOSING_SSE_INTERVAL') or '2')
# A thread is the one screen where two seconds reads as late: somebody is
# waiting for a reply. Costs one indexed query a second per open thread.
CHAT_SSE_INTERVAL = float(os.environ.get('EXPOSING_CHAT_SSE_INTERVAL') or '1')
# An open stream costs a task, a poll every tick and one of a user's stream
# slots for as long as it lives. Both EventSource clients carry a cursor and
# reopen on their own — the streams write `retry:` and read Last-Event-ID — so
# ending one every five minutes costs the reader nothing, and an hour-long hold
# no longer outlives a deploy.
SSE_MAX_LIFE = float(os.environ.get('EXPOSING_SSE_MAX_LIFE') or '300')
# Notifications and chat each hold one stream per tab, so three tabs is the
# ordinary desk: a cap of three refused the fourth tab mid-demo.
SSE_STREAMS_PER_USER = int(os.environ.get('EXPOSING_SSE_STREAMS') or '8')
WS_SOCKETS_PER_USER = int(os.environ.get('EXPOSING_WS_SOCKETS') or '8')

DATABASES = {'default': _database()}

AUTH_USER_MODEL = 'accounts.User'

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'apps.accounts.auth.CookieJWTAuthentication',
        'rest_framework.authentication.TokenAuthentication',
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.AllowAny',
    ],
    'DEFAULT_PAGINATION_CLASS': 'apps.common.pagination.KeysetPagination',
    'PAGE_SIZE': 10,
    'EXCEPTION_HANDLER': 'apps.common.errors.exception_handler',
    'DEFAULT_THROTTLE_CLASSES': [
        'apps.common.throttles.DeskAnonThrottle',
        'apps.common.throttles.DeskUserThrottle',
    ],
    # The read ceilings are the spam desk's rows now; these rates are only what a
    # request is measured against while the desk itself cannot be read.
    'DEFAULT_THROTTLE_RATES': {
        'anon': '120/min',
        'user': '600/min',
    },
}

CACHES = {
    'default': (
        {'BACKEND': 'django.core.cache.backends.redis.RedisCache', 'LOCATION': REDIS_URL}
        if REDIS_ON else
        {
            'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
            'LOCATION': 'exposing',
            # No Redis on the free tier, so throttle keys and cached fragments
            # live in this heap and the ceiling has to be a number somebody
            # chose: LocMem's own default is small enough that a minute of
            # distinct IPs evicts each other's counters, and a limiter that
            # cannot see its own keys is not one. Ten thousand counters is a
            # couple of megabytes. A blank env value reads as unset, as every
            # other value in this file does.
            'MAX_ENTRIES': int(os.environ.get('DJANGO_CACHE_MAX_ENTRIES') or '10000'),
            'CULL_FREQUENCY': int(os.environ.get('DJANGO_CACHE_CULL_FREQUENCY') or '3'),
        }
    )
}

CELERY_BROKER_URL = REDIS_URL
CELERY_RESULT_BACKEND = REDIS_URL
# Nothing in this deployment runs a worker, so tasks execute inline. Reaching
# for a broker by default once cost every sign-in a 500. Set CELERY_ALWAYS_EAGER=0
# at the same time as you add a `celery worker` service, never before.
CELERY_TASK_ALWAYS_EAGER = (os.environ.get('CELERY_ALWAYS_EAGER') or '1') == '1'
CELERY_TASK_EAGER_PROPAGATES = False
CELERY_BEAT_SCHEDULE = {
    'prune-expired-auth-rows': {
        'task': 'apps.accounts.tasks.prune_expired_auth_rows',
        'schedule': 3600.0,
    },
    # The watches below all existed as page loads. Beat is what makes them true on a
    # box where nobody has the console open: one beat container, so a job never runs
    # twice at once, and every interval is set against the cost of the check rather
    # than against how fast the thing it measures can change.
    'scan-alerts': {
        # Five minutes, which is also how long the storage figure this scan reads is
        # cached, so a scan never walks the upload directory twice for one number.
        # An alert that lands four minutes late is still the first person to know.
        'task': 'apps.adminpanel.tasks.scan_alerts',
        'schedule': 300.0,
    },
    'sweep-coin-proofs': {
        # The window is measured in days and the desk reads the count when it opens
        # the queue, so an hourly pass is already earlier than anyone needs it.
        'task': 'apps.adminpanel.tasks.sweep_proofs',
        'schedule': 3600.0,
    },
    'close-expired-campaigns': {
        # Beat is the only place that may open a database connection on a timer.
        # This clock used to ride /api/ping/, and since the compose healthcheck
        # opens that door every 20 seconds per replica, four replicas pinning
        # persistent connections filled Postgres's hundred seats with idle
        # sockets and every real request started answering "too many clients".
        'task': 'apps.promotions.tasks.close_expired_campaigns',
        'schedule': 60.0,
    },
    'publish-scheduled-posts': {
        # Thirty seconds, because a person who scheduled a post for 7:00 means the post
        # appears around 7:00 and the app is not open to carry it there. A pass reads at
        # most a few dozen rows, and one beat container means the clock never ticks twice.
        'task': 'apps.posts.tasks.publish_scheduled_posts',
        'schedule': 30.0,
    },
    'heal-comment-tallies': {
        # Every door that writes a comment keeps the columns in step, and this is the
        # net under the ones that do not: an import, a hand-edited row, a bug. Six
        # hours because the heal reads the whole post table, and a drift left for that
        # long is a number on a card nobody can prove from the row count anyway.
        'task': 'apps.comments.tasks.heal_tallies',
        'schedule': 21600.0,
    },
}

# `get_connection()` — and therefore send_mail — reads EMAIL_BACKEND. The name
# this file used to set, DEFAULT_EMAIL_BACKEND, is only what mail_admins() falls
# back to, so every OTP was dialled into localhost:25 and sat there for four
# seconds before fail_silently swallowed it. Console keeps the code in the
# service log until real SMTP lands.
# `or`, not a default argument: Render saves an empty key as '', and Django
# raises ImproperlyConfigured the moment an import path is blank.
EMAIL_BACKEND = os.environ.get('EMAIL_BACKEND') or 'django.core.mail.backends.console.EmailBackend'
DEFAULT_EMAIL_BACKEND = EMAIL_BACKEND
# Python opens a socket with no deadline, so one unreachable SMTP host was enough
# to hold a sign-up request open until the proxy gave up — which is the spinner,
# not a bug in the form. Ten seconds is longer than any working send.
EMAIL_TIMEOUT = float(os.environ.get('EMAIL_TIMEOUT') or '10')
# Providers differ in their API and nothing of theirs is worth a dependency: they
# all speak SMTP, so the dashboard picks the host and the key. Both encryption
# flags stay False when unset, because the text 'False' is truthy in Python.
EMAIL_HOST = os.environ.get('EMAIL_HOST') or 'localhost'
EMAIL_PORT = int(os.environ.get('EMAIL_PORT') or '25')
EMAIL_HOST_USER = os.environ.get('EMAIL_HOST_USER') or ''
EMAIL_HOST_PASSWORD = os.environ.get('EMAIL_HOST_PASSWORD') or ''
EMAIL_USE_TLS = (os.environ.get('EMAIL_USE_TLS') or '').lower() in ('1', 'true', 'yes')
EMAIL_USE_SSL = (os.environ.get('EMAIL_USE_SSL') or '').lower() in ('1', 'true', 'yes')
# Resend, Postmark and the rest refuse a letter whose sender is not a domain that
# was proved in their dashboard, so the address is a setting and not a string in
# the call — one key per deployment decides who the mail is from.
DEFAULT_FROM_EMAIL = os.environ.get('DEFAULT_FROM_EMAIL') or 'no-reply@exposing.app'
SERVER_EMAIL = DEFAULT_FROM_EMAIL
# A public absolute URL is required by mail clients. Blank uses the Exposing icon
# on SITE_URL; deployments can point this at their own CDN without a code change.
EMAIL_LOGO_URL = os.environ.get('EMAIL_LOGO_URL') or ''
# Emails quote a link back to the site; on Render the frontend lives on another
# host, so this is the browser origin rather than the API's own. It is also the
# address a push card is drawn from: the worker that shows it lives under one
# origin, and that origin is what the browser prints as the source of the card.
SITE_URL = (os.environ.get('EXPOSING_SITE_URL') or 'https://exposing.online').rstrip('/')
# Render's free web services refuse outbound SMTP on 25, 465 and 587, so on that
# host EMAIL_BACKEND is apps.common.email.EmailBackend and this key is the mail
# settings. Both exist because neither provider works on the other's network.
RESEND_API_KEY = os.environ.get('RESEND_API_KEY') or ''
RESEND_API_URL = os.environ.get('RESEND_API_URL') or 'https://api.resend.com/emails'
GOOGLE_CLIENT_ID = os.environ.get('GOOGLE_CLIENT_ID', '')
# Every address a browser is allowed to hold a filed push worker under. A card
# written to an address from any other origin lands on a site that no longer
# exists, so the sender checks the row against this list before it signs. The
# console is listed beside the member site because a staff seat is woken here.
PUSH_ORIGINS = _env_list(
    'EXPOSING_PUSH_ORIGINS',
    'https://exposing.online,https://www.exposing.online,'
    'https://user-admin-user.exposing.online',
)
# The console's own address, read from the same row nginx already requires of
# every deploy. The push door refuses to file a browser address from an origin
# it does not serve and the desk is an origin of its own, so it is unioned into
# that list from here rather than left inside EXPOSING_PUSH_ORIGINS: that row is
# an override an operator writes with the member site in mind, and the desk's
# switch must not die quietly when somebody edits it.
ADMIN_URL = (
    os.environ.get('EXPOSING_ADMIN_URL')
    or 'https://' + (os.environ.get('EXPOSING_ADMIN_DOMAIN') or 'user-admin-user.exposing.online')
).rstrip('/')

# Web Push (VAPID). A pair generated once with `python manage.py pushkeys` and
# kept here as raw base64url — no PEM, because an environment key cannot hold
# newlines honestly. Both halves are needed to send; the public half alone is
# what a browser asks its user about. Left blank, the platform quietly does no
# pushing and the in-app bell carries every event on its own.
VAPID_PUBLIC_KEY = (os.environ.get('VAPID_PUBLIC_KEY') or '').strip()
VAPID_PRIVATE_KEY = (os.environ.get('VAPID_PRIVATE_KEY') or '').strip()
# VAPID says who is writing, in an email address, and a push service will
# quarantine mail from an address that goes nowhere. The support mailbox is the
# one that a human reads.
VAPID_CLAIMS_EMAIL = (os.environ.get('VAPID_CLAIMS_EMAIL') or 'support@exposing.app').strip()

# Phone push, sent through the Expo push service. The Firebase and Apple keys are
# uploaded to the build service (`eas credentials`) and never sit on this server:
# a POST here carries a card for both platforms at once. An access token is
# optional — it lifts the ceiling from eight requests a second, which one member's
# two phones will not reach — so the only value a deployment must add is the kill
# switch, and a development box can leave it at its default.
EXPO_PUSH_TOKEN = (os.environ.get('EXPO_PUSH_TOKEN') or '').strip()
EXPO_PUSH_ENABLED = (os.environ.get('EXPO_PUSH_ENABLED') or '1').strip() != '0'

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_BROWSER_XSS_FILTER = True
X_FRAME_OPTIONS = 'DENY'
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'
CSRF_COOKIE_SAMESITE = 'Lax'
if not DEBUG:
    # Render and Vercel both terminate TLS at their proxy, so the app only sees
    # http:// unless the forwarded protocol is trusted.
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True

CORS_ALLOWED_ORIGINS = _env_list('CORS_ALLOWED_ORIGINS', 'http://localhost:3000,http://127.0.0.1:3000')
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = _env_list('DJANGO_CSRF_TRUSTED_ORIGINS')

EXPOSING_REPORT_THRESHOLD = int(os.environ.get('EXPOSING_REPORT_THRESHOLD') or '3')
EXPOSING_RATE_LIMITS = (os.environ.get('EXPOSING_RATE_LIMITS') or '1') == '1'
# How many trusted proxies stand in front of the app, each appending the address it
# saw to X-Forwarded-For. Nginx forwards none of the visitor's own header: it writes
# the one address real_ip restored (or the connection address when the caller is not
# Cloudflare) as the only hop, so the count stays 1 on this box and the requester
# never gets a vote on what the throttles count.
EXPOSING_NUM_PROXIES = int(os.environ.get('NUM_PROXIES') or '1')

# Cloudflare Turnstile, the bot check in front of the credential doors. The site key
# is public and travels to every login screen through /api/meta/; the secret stays
# here. Neither row set means no check runs, so a development box can leave both out.
TURNSTILE_SITE_KEY = (os.environ.get('TURNSTILE_SITE_KEY') or '').strip()
TURNSTILE_SECRET_KEY = (os.environ.get('TURNSTILE_SECRET_KEY') or '').strip()
# Checking a token and demanding one are separate because an installed phone app is
# updated by the person holding it. Off means a request that carries a token is
# answered and one that dodges it is not.
TURNSTILE_STRICT = (os.environ.get('TURNSTILE_STRICT') or '0').strip() == '1'

# Hosted platforms keep a log, not a file, and that log is the only way to learn
# what a "server could not finish that request" screenshot actually was. stdout,
# and every line carries the request id the client was handed back.
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'filters': {'request_id': {'()': 'apps.common.middleware.RequestIdFilter'}},
    'formatters': {
        'request': {'format': '%(asctime)s %(levelname)s [%(request_id)s] %(name)s: %(message)s'},
    },
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
            'formatter': 'request',
            'filters': ['request_id'],
            'stream': 'ext://sys.stdout',
        },
    },
    'root': {'handlers': ['console'], 'level': 'WARNING'},
    'loggers': {
        # Ours: failed requests, slow requests, swallowed mail failures.
        'apps': {'handlers': ['console'], 'level': 'INFO', 'propagate': False},
        'exposing': {'handlers': ['console'], 'level': 'INFO', 'propagate': False},
        # The traceback for a 500. RequestIdMiddleware already writes the one-line
        # summary of every 4xx, so this stays at ERROR rather than saying it twice.
        'django.request': {'handlers': ['console'], 'level': 'ERROR', 'propagate': False},
        'django.security': {'handlers': ['console'], 'level': 'WARNING', 'propagate': False},
    },
}

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'whitenoise.storage.CompressedStaticFilesStorage'},
}
MEDIA_URL = 'media/'
# A hosted filesystem is disposable; a mounted disk keeps what people upload
# between deploys. Point MEDIA_DISK at a Render disk mount path when you have one.
MEDIA_ROOT = Path(os.environ.get('MEDIA_DISK') or '') if os.environ.get('MEDIA_DISK') else BASE_DIR / 'media'
# Where an upload's bytes live. 'row' keeps them in the database, which is the only
# place a rebuild from the image cannot erase, and is what the hosted demo needs.
# 'disk' writes them under MEDIA_ROOT instead, which on a box that mounts a named
# volume outlives every deploy and, more than that, is a file a web server can hand
# to a browser by itself: a row has no choice but to travel through a request worker,
# so a thousand people looking at one photo costs a thousand reads by the same four
# processes that sign people in. Only a filesystem the proxy can read is asked not to.
# A receipt stays in a row either way, because /media must never answer for it.
# 'r2' keeps the bytes in Cloudflare R2 under the same key the URL names: the one
# place a rebuild cannot erase and a CDN can serve without a request worker. The
# bucket's public domain answers /media misses as a redirect. All five rows below
# are required in that mode, so a half set cannot put uploads where nobody can
# read them; a receipt PDF stays in its row either way, because /media must never
# answer for a document.
MEDIA_STORE = (os.environ.get('EXPOSING_MEDIA_STORE') or 'row').strip().lower()
if MEDIA_STORE not in ('row', 'disk', 'r2'):
    raise RuntimeError(f"EXPOSING_MEDIA_STORE says {MEDIA_STORE!r}, which is neither row, disk nor r2.")
R2_ENDPOINT = (os.environ.get('EXPOSING_R2_ENDPOINT') or '').strip()
R2_BUCKET = (os.environ.get('EXPOSING_R2_BUCKET') or '').strip()
R2_ACCESS_KEY_ID = (os.environ.get('EXPOSING_R2_ACCESS_KEY_ID') or '').strip()
R2_SECRET_ACCESS_KEY = (os.environ.get('EXPOSING_R2_SECRET_ACCESS_KEY') or '').strip()
R2_PUBLIC_DOMAIN = (os.environ.get('EXPOSING_R2_PUBLIC_DOMAIN') or '').strip().rstrip('/')
if MEDIA_STORE == 'r2' and not (
    R2_ENDPOINT and R2_BUCKET and R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY and R2_PUBLIC_DOMAIN
):
    raise RuntimeError(
        'EXPOSING_MEDIA_STORE=r2 also needs EXPOSING_R2_ENDPOINT, EXPOSING_R2_BUCKET, '
        'EXPOSING_R2_ACCESS_KEY_ID, EXPOSING_R2_SECRET_ACCESS_KEY and EXPOSING_R2_PUBLIC_DOMAIN.'
    )
# The takedown purge. A media URL is served by the CDN in front of the bucket, which
# holds a copy of every object for up to a day after the bucket has dropped it, so a
# deleted upload stays reachable through the edge until then. A purge token scoped to
# one zone's cache is what makes takedown immediate; without both rows the deletion
# still removes the row and the object, and the edge copy simply ages out on the TTL.
CLOUDFLARE_ZONE_ID = (os.environ.get('EXPOSING_CLOUDFLARE_ZONE_ID') or '').strip()
CLOUDFLARE_PURGE_TOKEN = (os.environ.get('EXPOSING_CLOUDFLARE_PURGE_TOKEN') or '').strip()
# Off only when something in front of Django (a CDN, an nginx) owns /media.
SERVE_MEDIA = (os.environ.get('DJANGO_SERVE_MEDIA') or '1') == '1'

# Error reporting. Read here, installed from apps/common/apps.py's ready(): settings.py
# is still executing at this line, and a SDK configured from inside it inherits a
# settings object that is only half built. No DSN means no reporting, so an
# environment that never sets this row - a laptop, a CI run - sends nothing.
SENTRY_DSN = (os.environ.get('SENTRY_DSN') or '').strip()
# Render hands out the commit sha of what it deployed for free, which is what makes a
# report say "the build from this push" instead of "some build". Without it every
# traceback lands against a release nobody can point at a deploy with.
SENTRY_RELEASE = (os.environ.get('SENTRY_RELEASE') or os.environ.get('RENDER_GIT_COMMIT') or '').strip()
SENTRY_ENVIRONMENT = (
    os.environ.get('SENTRY_ENVIRONMENT')
    or ('render' if os.environ.get('RENDER_GIT_COMMIT') else 'local')
).strip()

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
# See apps/common/hashing.py: Django's own default work factor costs 3.4s per
# sign-in on this CPU, and sign-in is the first thing every visitor does. The
# second entry still verifies the hashes the old default wrote.
PASSWORD_HASHERS = [
    'apps.common.hashing.WorkFactorPasswordHasher',
    'django.contrib.auth.hashers.PBKDF2PasswordHasher',
    'django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher',
    'django.contrib.auth.hashers.Argon2PasswordHasher',
    'django.contrib.auth.hashers.BCryptSHA256PasswordHasher',
    'django.contrib.auth.hashers.ScryptPasswordHasher',
]
import sys
if "test" in sys.argv:
    PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
