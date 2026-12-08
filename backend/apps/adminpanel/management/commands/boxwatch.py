"""Say what this box can see about itself, in the words the alerts desk reads.

The desk keeps rows for what cannot be measured out of a table, and four of them are
measurable from inside the deployment: the public door, the queue, the last dump and the
write-ahead log archive. Until now nothing stamped them, so the honest row on the screen
was the one `_pulses` writes for a reporter nobody ever wired up, which is true on the day
before launch and useless on the day after.

Two doors can be probed and they fail for different reasons, so the person reading at 3am
has to be told which one to go fix. The container address answers from the process itself;
the public URL answers through nginx, TLS and the firewall. Only the first is on by
default: reaching your own domain from inside your own network depends on the host
hairpinning it back, and a probe that cannot do that would report the edge down forever.

Nothing here decides whether a number is trouble. The desk owns the thresholds and this
reports what it saw, so moving a limit stays a settings change rather than a deploy.
"""

import json
import os
import time
import urllib.error
import urllib.request

from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.adminpanel.models import AdminPulse

# The queue's own name: Celery's default, and the only thing on this box that decides it.
QUEUE = os.environ.get('CELERY_TASK_QUEUE') or 'celery'
BODY_LIMIT = 4096


def probe(url, timeout):
    """One door: the answer it gave, in a sentence, or that it gave none at all."""
    started = time.monotonic()
    code, raw = 0, b''
    try:
        # The edge writes this header on every request, and with DEBUG off the
        # application redirects plain HTTP to TLS without it, so a probe aimed at the
        # service by its docker name would follow a 301 to a port nothing speaks TLS on
        # and report the site as down while every real reader is being served.
        ask = urllib.request.Request(url, headers={'X-Forwarded-Proto': 'https'})
        with urllib.request.urlopen(ask, timeout=timeout) as answer:
            code, raw = answer.getcode(), answer.read(BODY_LIMIT)
    except urllib.error.HTTPError as answer:
        # A 500 is an answer, and the one that matters here says so in its body.
        code, raw = answer.code, answer.read(BODY_LIMIT)
    except Exception as exc:  # noqa: BLE001 - any failure of the wire is the same news
        return 'fail', f'{url} gave no answer ({type(exc).__name__})', 0
    ms = int((time.monotonic() - started) * 1000)
    if code != 200:
        return 'fail', f'{url} answered {code} in {ms} ms', ms
    body = raw.decode('utf-8', 'replace')
    if '"degraded"' in body:
        # /api/health/ names the part that is not answering, and that is the sentence
        # worth reading, so it travels instead of a number that only means "something".
        return 'warn', f'{url} answered degraded in {ms} ms: {_unhealthy(body)}', ms
    return 'ok', f'{url} answered 200 in {ms} ms', ms


def _unhealthy(body):
    """Which check said no, pulled out of the health payload without trusting its shape."""
    try:
        data = json.loads(body)
    except ValueError:
        return 'the body says so'
    names = []
    for key, value in (data.get('checks') or {}).items():
        if isinstance(value, dict) and not value.get('ok', True):
            names.append(key)
    for key in ('database', 'cache', 'worker', 'email'):
        value = data.get(key)
        if isinstance(value, dict) and value.get('ok') is False:
            names.append(key)
    return ', '.join(dict.fromkeys(names)) or 'nothing named'


def web(public_url, direct_url, timeout):
    """The doors that were named, as one report, with whichever one broke in the sentence.

    The public URL is opt-in rather than assumed, because a container reaching its own
    domain depends on the host network hairpinning it back, and on a provider that does
    not, the probe would cry "the edge is down" every minute forever. What only something
    outside the box can prove belongs to an outside monitor, which is what the detail says
    when the door was not named.
    """
    if not public_url:
        state, detail, ms = probe(direct_url, timeout)
        return (state, detail + '. Nothing outside the box was probed, so this says nothing about '
                'DNS, the certificate or the firewall.', ms)
    outside = probe(public_url, timeout)
    inside = probe(direct_url, timeout)
    if outside[0] == 'fail' and inside[0] != 'fail':
        return ('fail', 'The API answers from inside the box and the public URL does not, which is '
                        'nginx, the certificate or the firewall rather than the application. '
                        + outside[1], outside[2])
    states = (outside[0], inside[0])
    state = 'fail' if 'fail' in states else ('warn' if 'warn' in states else 'ok')
    return state, f'{outside[1]}; {inside[1]}', outside[2]


def dumps(directory, now=None):
    """What the dump job last said, from the markers it leaves on its volume.

    The age of the last good dump is not judged here: `alert_backup_stale_hours` is the
    desk's number and it reads the stamp's own time. What only a process on this box can
    know is that the most recent attempt failed, which the dump records in a second
    marker so a failed run never looks like the previous good one.
    """
    now = now or time.time()
    good = _mtime(os.path.join(directory, 'LAST_OK'))
    bad = _mtime(os.path.join(directory, 'LAST_FAIL'))
    if bad and bad > good:
        return 'fail', f'The last dump attempt failed {_ago(now - bad)} ago and nothing since has succeeded.'
    if not good:
        return 'fail', f'No LAST_OK marker in {directory}, so this box has never completed a dump.'
    return 'ok', f'Last encrypted dump {_ago(now - good)} ago, {len(_dumps_held(directory))} files on the volume.'


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0


def _dumps_held(directory):
    try:
        return [name for name in os.listdir(directory) if name.endswith('.dump.enc')]
    except OSError:
        return []


def _ago(seconds):
    seconds = int(seconds)
    if seconds < 5400:
        return f'{max(1, seconds // 60)} min'
    return f'{seconds // 3600} h'


def archive():
    """Whether the write-ahead log is still leaving the cluster, read off the server.

    The dump markers above say nothing about this, and the gap is the expensive one: a
    nightly dump that succeeds beside an archiver that cannot write leaves a site that
    restores to eleven o'clock yesterday and to no minute in between, which is only
    discovered when somebody needs a minute. The usual cause is a volume owned by root
    while the postmaster runs as another user, and postgres reports it by quietly
    retrying forever rather than by making the site slower.

    Nothing is invented here. pg_stat_archiver is Postgres' own count of what the
    archiver managed, so the two numbers that matter are whether the last attempt
    failed, and whether anything has ever been archived at all.
    """
    from django.db import connection

    try:
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT archived_count, failed_count, last_failed_time, last_archived_time '
                'FROM pg_stat_archiver'
            )
            archived, failed, last_failed, last_archived = cursor.fetchone()
    except Exception as exc:  # noqa: BLE001 - the database is a third party on this path
        return 'warn', f'The WAL archiver could not be read ({type(exc).__name__})'
    if last_failed and (not last_archived or last_failed > last_archived):
        return 'fail', (f'The last WAL segment failed to archive {last_failed:%H:%M} and nothing has '
                        f'archived since; {archived} segment(s) ever made it. Point-in-time recovery is off.')
    if not archived:
        return 'warn', 'No WAL segment has been archived yet, so a restore reaches only the last full dump.'
    return 'ok', (f'{archived} WAL segment(s) archived, {failed} refused attempt(s) since the stats were reset. '
                  'The archive is ahead.')


def queue(timeout):
    """How much work is waiting for a worker, read straight off the broker."""
    try:
        import redis
        client = redis.Redis.from_url(settings.CELERY_BROKER_URL, socket_timeout=timeout)
        waiting = int(client.llen(QUEUE))
    except Exception as exc:  # noqa: BLE001 - the broker is a third party on this path
        return 'warn', f'The queue could not be read ({type(exc).__name__})', None
    detail = f'{waiting} job(s) waiting on "{QUEUE}".'
    if waiting > 40:
        # A depth this size is not a burst, it is a worker that is not keeping up, and a
        # number on its own reads the same either way. The desk still decides at how
        # many this becomes an alert.
        detail += ' Nothing is draining it, so read this as a backlog rather than a spike.'
    return 'ok', detail, waiting


def connections():
    """How many database sessions the cluster is holding right now, against its ceiling.

    This is the number the December 2026 load test found to be the box's one wall: past
    the ceiling, every door answers 500 at once, and a pool that is not allowed to shrink
    keeps the wall standing after the traffic has gone home. The desk has to hear about
    it while there is still room, not when the first member sees an error.
    """
    from django.db import connection

    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT count(*), current_setting('max_connections')::int "
                'FROM pg_stat_activity WHERE datname = current_database()'
            )
            held, ceiling = cursor.fetchone()
    except Exception as exc:  # noqa: BLE001 - the database is a third party on this path
        return 'warn', f'The connection count could not be read ({type(exc).__name__})', None
    counts = {'open': held, 'max': ceiling}
    detail = f'{held} of {ceiling} database connections held.'
    if held >= ceiling - 5:
        return 'fail', detail + ' The cluster is at its door; the next sessions will be refused.', counts
    return 'ok', detail, counts


class Command(BaseCommand):
    help = (
        'Probe the public door, the API behind it, the job queue and the last dump, and '
        'stamp what they said into the alerts desk. --every holds a container open.'
    )

    def add_arguments(self, parser):
        parser.add_argument('--public-url', default='',
                            help='Optional. What to aim at from outside, e.g. https://exposing.test/api/ping/. '
                                 'Also EXPOSING_WATCH_PUBLIC. Unset, only the box is probed.')
        parser.add_argument('--direct-url', default='',
                            help='Defaults to http://api:8000/api/health/, or EXPOSING_WATCH_DIRECT.')
        parser.add_argument('--backup-dir', default='')
        parser.add_argument('--timeout', type=float, default=0)
        parser.add_argument('--every', type=int, default=0,
                            help='Seconds between passes. 0 runs once and stops, which is what cron wants.')

    def handle(self, *args, **options):
        every = max(0, int(options['every'] or 0))
        while True:
            for line in self.pass_once(options):
                self.stdout.write(line)
            if not every:
                return
            time.sleep(every)

    def pass_once(self, options):
        """One round of every reporter, each apart, so one failure says nothing about the rest."""
        timeout = options['timeout'] or float(os.environ.get('EXPOSING_WATCH_TIMEOUT') or 10)
        public = options['public_url'] or os.environ.get('EXPOSING_WATCH_PUBLIC') or ''
        direct = (options['direct_url'] or os.environ.get('EXPOSING_WATCH_DIRECT')
                  or 'http://api:8000/api/health/')
        backup_dir = options['backup_dir'] or os.environ.get('BACKUP_DIR') or '/backups'

        state, detail, ms = web(public, direct, timeout)
        lines = [self._stamp('web', 'The public site', state, detail, {'ms': ms})]
        state, detail = dumps(backup_dir)
        lines.append(self._stamp('backup', 'Backups', state, detail))
        state, detail = archive()
        lines.append(self._stamp('archive', 'The WAL archive', state, detail))
        state, detail, waiting = queue(timeout)
        lines.append(self._stamp('jobs', 'The job queue', state, detail, {'waiting': waiting}))
        state, detail, counts = connections()
        lines.append(self._stamp('dbconn', 'Database connections', state, detail, counts))
        return lines

    def _stamp(self, key, label, state, detail, counts=None):
        """Write the reporter's word, keeping the count of times it has spoken.

        `stamps` is what tells a wired-up reporter that went quiet an hour ago from one
        that has never run at all, which is the difference between a job to fix and a
        job to install.
        """
        row = AdminPulse.objects.filter(key=key).first()
        row = row or AdminPulse(key=key, label=label, state=state, detail=detail, stamped_at=timezone.now())
        row.label = label
        row.state = state
        row.detail = detail[:240]
        row.counts = counts or {}
        row.stamped_at = timezone.now()
        row.stamps = (row.stamps or 0) + 1
        row.save()
        return f'{key}: {row.state} - {row.detail}'
