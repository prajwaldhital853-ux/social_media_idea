"""The one door a queued letter leaves through, and the table that remembers it.

Two failures used to live here. A letter was carried by a daemon thread, so a
redeploy landing between the business write and the provider's answer lost the
notice with nothing left to show it was ever meant to exist. That is how a
promotion request could reach the desk and never reach an inbox. And every notice
started its own thread, so a busy minute posted one request per letter against
Resend's ten requests a second, and the ones past the ceiling were refused with no
second attempt.

So the promise is written down first, and one loop does the sending: a few letters
in flight, spaced under the ceiling, and a refusal retried until either the
provider answers or the sentence it gave says waiting will not help.

A one-time code is deliberately not on this path. It lives ten minutes, and a
stored copy of it would sit in the database long after the only thing it was worth.
"""

import json
import logging
import os
import queue
import sys
import threading
import time
from datetime import timedelta

from django.db import DatabaseError, close_old_connections, connections, transaction
from django.utils import timezone

from apps.common.email import MailError
from apps.common.tasks import send_branded_email, send_welcome_email

logger = logging.getLogger(__name__)

# Resend answers ten requests per second for the whole team, across every key. The
# ceiling is the console's own test send and any future worker too, so the sender
# stays a little under it instead of exactly at it.
REQUESTS_PER_SECOND = 8
CONCURRENCY = 4
MAX_ATTEMPTS = 6
LEASE_SECONDS = 120
POLL_SECONDS = 5
BACKOFF_SECONDS = (5, 20, 60, 180, 600, 900)
KEEP_DAYS = 30

# Only these letters are kept. The name is the one a Celery queue would carry, so
# the row says the same thing in either mode.
TASKS = {
    'apps.common.tasks.send_branded_email': send_branded_email,
    'apps.common.tasks.send_welcome_email': send_welcome_email,
}

# Commands that must not get a background sender: the suite asserts about mail
# through its own fakes, and a thread it cannot see makes those assertions lie.
QUIET_COMMANDS = frozenset((
    'test', 'migrate', 'makemigrations', 'shell', 'shell_plus', 'dbshell', 'flush',
    'dumpdata', 'loaddata', 'collectstatic', 'createsuperuser', 'seed_demo', 'seed',
))

_wake = threading.Event()
_gate = threading.Lock()
_next_slot = 0.0
_last_prune = 0.0
_loop = None
_loop_lock = threading.Lock()


def _model():
    """Imported per call: this module loads while the app registry is still open."""
    from apps.common.models import Outbox
    return Outbox


def task_name(task):
    """The name Celery would queue this task under, or an empty string."""
    try:
        name = getattr(task, 'name', None)
    except Exception:
        return ''
    return name if isinstance(name, str) else ''


def loop_allowed():
    """Whether this process may run the sender at all.

    The switch exists because the loop is the only thing that drains the backlog, so
    turning it off has to fall back to the thread rather than stop the mail.
    """
    if os.environ.get('MAIL_OUTBOX_LOOP', '1').strip().lower() in ('0', 'false', 'off', 'no'):
        return False
    command = sys.argv[1] if len(sys.argv) > 1 else ''
    if command in QUIET_COMMANDS:
        return False
    return provider_configured()


def provider_configured():
    """Whether there is a real provider behind this backend.

    A log-only backend has nothing to retry and nothing to survive: the test suite
    reads the same letters out of `mail.outbox` in the same breath it sent them, and
    a background sender would let its assertions run before the mail did.
    """
    from django.core import mail as django_mail

    try:
        connection = django_mail.get_connection()
    except Exception:
        return False
    name = f'{connection.__class__.__module__}.{connection.__class__.__name__}'
    return not name.startswith((
        'django.core.mail.backends.console',
        'django.core.mail.backends.locmem',
        'django.core.mail.backends.filebased',
        'django.core.mail.backends.dummy',
    ))


def submit(task, args):
    """Write the promise and wake the sender. Returns None when this letter must use the thread.

    Nothing here blocks on the provider: the request that files a promotion goes
    back with its answer while the letter is still waiting its turn.
    """
    name = task_name(task)
    if name not in TASKS or not loop_allowed():
        return None
    Outbox = _model()
    try:
        stored = json.loads(json.dumps(list(args), default=str))
    except (TypeError, ValueError):
        logger.exception('Could not store a copy of the %s letter', name)
        return None
    try:
        row = Outbox.objects.create(
            to=str(args[0])[:320] if args else '',
            subject=str(args[1])[:200] if len(args) > 1 else '',
            task=name,
            args=stored,
        )
    except Exception:
        # A database that will not take the row is exactly the moment the old
        # behaviour is better than losing the letter.
        logger.exception('Could not write the %s letter to the outbox', name)
        return None
    start_loop()
    _wake.set()
    return row


def start_loop():
    """The sender, once per process, started by the first letter that needs it."""
    global _loop
    with _loop_lock:
        if _loop is not None and _loop.is_alive():
            return True
        if not loop_allowed():
            return False
        _loop = threading.Thread(target=_serve, name='mail-outbox', daemon=True)
        _loop.start()
        return True


def _serve():
    logger.info('The mail outbox sender is running')
    while True:
        _wake.wait(POLL_SECONDS)
        _wake.clear()
        try:
            close_old_connections()
            while drain():
                pass
            _prune()
        except Exception:
            logger.exception('The mail outbox sender failed a pass')
        finally:
            connections.close_all()


def pace():
    """Space the provider calls so a burst never spends more than the ceiling.

    The outbox letters queue themselves through here, and so does the thread path in
    `mail.py`: Resend counts requests per second for the whole team, so a code sent
    from a thread and a notice sent from the loop are the same ten a second.
    """
    global _next_slot
    with _gate:
        now = time.monotonic()
        slot = now if now > _next_slot else _next_slot
        _next_slot = slot + 1.0 / REQUESTS_PER_SECOND
        wait = slot - now
    if wait > 0:
        time.sleep(wait)


def _claim(limit):
    """Take the due letters, so a second pass or worker cannot pick the same one.

    A letter leased here and lost to a restart comes back after `LEASE_SECONDS` and
    may then go twice if the provider had already taken it. A notice sent twice is a
    better day than a notice nobody can prove was ever sent.
    """
    Outbox = _model()
    now = timezone.now()
    with transaction.atomic():
        rows = list(
            Outbox.objects.select_for_update(skip_locked=True)
            .filter(state=Outbox.State.QUEUED, available_at__lte=now)
            .order_by('available_at', 'pk')[:limit]
        )
        for row in rows:
            row.attempts += 1
            row.available_at = now + timedelta(seconds=LEASE_SECONDS)
            row.save(update_fields=['attempts', 'available_at'])
    return rows


def drain(limit=CONCURRENCY):
    """Send the due letters. Returns how many this pass took."""
    rows = _claim(limit)
    if not rows:
        return 0
    todo = queue.Queue()
    for row in rows:
        todo.put(row)
    threads = [threading.Thread(target=_work, args=(todo,), daemon=True)
               for _ in range(min(CONCURRENCY, len(rows)))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return len(rows)


def _work(todo):
    try:
        while True:
            try:
                row = todo.get_nowait()
            except queue.Empty:
                return
            try:
                post(row)
            except Exception:
                logger.exception('Could not post the outbox letter %s', row.pk)
    finally:
        connections.close_all()


def post(row):
    """Run one letter now. True only when the provider took it."""
    task = TASKS.get(row.task)
    if task is None:
        _mark(row, row.State.FAILED, f'No mail task named {row.task} is registered.')
        return False
    pace()
    try:
        task(*row.args)
    except Exception as err:
        _retry(row, err)
        return False
    _mark(row, row.State.SENT, '', sent=True)
    return True


def _worth_another_try(err):
    """A refusal that will fix itself is worth waiting on; one that will not is a lie twice."""
    if isinstance(err, DatabaseError):
        return True
    status = getattr(err, 'status', None)
    if status is not None:
        return status == 429 or status >= 500
    return isinstance(err, (MailError, OSError))


def _retry(row, err):
    detail = str(err) or err.__class__.__name__
    if not _worth_another_try(err):
        _mark(row, row.State.FAILED, detail)
        logger.warning('The %s letter to %s was refused: %s', row.subject, row.to, detail)
        return
    if row.attempts >= MAX_ATTEMPTS:
        _mark(row, row.State.FAILED, f'{detail} (after {row.attempts} tries)')
        logger.error('Gave up on the %s letter to %s after %s tries: %s',
                     row.subject, row.to, row.attempts, detail)
        return
    asked = getattr(err, 'retry_after', None)
    delay = asked if asked else BACKOFF_SECONDS[min(row.attempts - 1, len(BACKOFF_SECONDS) - 1)]
    _mark(row, row.State.QUEUED, detail, when=timezone.now() + timedelta(seconds=delay))
    if row.attempts == 1:
        logger.warning('The %s letter to %s will be tried again in %ss: %s',
                       row.subject, row.to, delay, detail)


def _mark(row, state, detail='', when=None, sent=False):
    row.state = state
    row.detail = str(detail)[:400]
    fields = ['state', 'detail']
    if when is not None:
        row.available_at = when
        fields.append('available_at')
    if sent:
        row.sent_at = timezone.now()
        # The letter is out, so the copy of what it said has no work left. One of
        # these bodies carries a staff seat's temporary password, and it should sit
        # in this table for the seconds the provider takes rather than the month.
        row.args = []
        fields.extend(['args', 'sent_at'])
    row.save(update_fields=fields)


def _prune():
    """Keep the proof of an hour's mail without keeping it forever."""
    global _last_prune
    now = time.monotonic()
    if now - _last_prune < 3600:
        return
    _last_prune = now
    Outbox = _model()
    cutoff = timezone.now() - timedelta(days=KEEP_DAYS)
    Outbox.objects.filter(state__in=(Outbox.State.SENT, Outbox.State.FAILED),
                          created_at__lt=cutoff).delete()
