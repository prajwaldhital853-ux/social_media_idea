"""Mail that never spends the request's clock.

Nothing in this deployment runs a Celery worker, so `.delay()` on a task is a
synchronous SMTP conversation inside the view. Every screen that sends one — the
sign-up code, the new-device code, a follower notice — then waits on a mail
provider, and a provider that stops answering looked exactly like a sign-up that
never finished.
"""

import logging
import threading

from django.conf import settings
from django.db import connections

from apps.common import outbox

logger = logging.getLogger(__name__)


def send_off_request(task, *args):
    """Hand a mail task to the queue, to the outbox, or to a thread when no one consumes it.

    A letter a person waits on goes through the outbox so it survives the process
    that promised it. A code does not: it is worth about ten minutes, and a thread
    that dies with it costs nothing the member did not already agree to.
    """
    if not getattr(settings, 'CELERY_TASK_ALWAYS_EAGER', True):
        return task.delay(*args)
    row = outbox.submit(task, args)
    if row is not None:
        return row
    thread = threading.Thread(target=_run, args=(task, args), daemon=True)
    thread.start()
    return None


def _run(task, args):
    try:
        # A thread must not inherit the request's connection: the request returns
        # and puts it back in the pool while this is still holding it.
        connections.close_all()
        # Resend counts ten requests a second for the whole team, and a code is
        # posted from this path while a notice is posted from the loop. One gate
        # covers both, so the two cannot add up to more than the provider allows.
        outbox.pace()
        task(*args)
    except Exception:
        logger.exception('Could not run the mail task %s', getattr(task, 'name', task))
