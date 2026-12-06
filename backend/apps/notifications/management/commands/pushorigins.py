"""Report the browser addresses the filed push workers were taken from.

A push endpoint names the browser's push service and never the site that
collected it, so a worker left behind on a retired domain keeps receiving cards
and keeps printing that dead domain as the source of every one. The sender drops
those rows as it comes across them, which only reaches a browser that was sent
something; this walks the whole table so the backlog goes in one pass.
"""

from django.core.management.base import BaseCommand

from apps.notifications import push
from apps.notifications.models import PushSubscription

UNKNOWN = '(no address recorded)'


class Command(BaseCommand):
    help = ('Show which address each filed browser was taken from, and drop the ones '
            'outside the sites this server sends from.')

    def add_arguments(self, parser):
        parser.add_argument(
            '--prune', action='store_true',
            help='Delete every browser filed outside the live addresses.',
        )

    def handle(self, *args, **options):
        keep = push.allowed_origins()
        counts = {}
        for origin in PushSubscription.objects.values_list('origin', flat=True):
            key = origin or UNKNOWN
            counts[key] = counts.get(key, 0) + 1
        if not counts:
            self.stdout.write('No browser is filed for push.')
            return
        for origin, total in sorted(counts.items(), key=lambda item: (-item[1], item[0])):
            mark = 'sends ' if origin in keep else 'stale '
            self.stdout.write(f'{mark} {total:5d}  {origin}')
        self.stdout.write('')
        self.stdout.write('live addresses: ' + (' '.join(sorted(keep)) or '(none)'))
        stale = PushSubscription.objects.exclude(origin__in=keep)
        total = stale.count()
        if not total:
            self.stdout.write(self.style.SUCCESS('Every filed browser is on a live address.'))
            return
        if options['prune']:
            gone = stale.delete()[0]
            self.stdout.write(self.style.SUCCESS(f'{gone} browser(s) dropped. They re-file on the next visit.'))
        else:
            self.stdout.write(self.style.WARNING(
                f'{total} browser(s) sit outside the live addresses. Re-run with --prune to drop them.'
            ))
