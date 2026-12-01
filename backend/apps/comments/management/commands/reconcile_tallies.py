"""Rebuild the stored comment tallies from the comments that are actually up.

Every number a card wears about comments lives in a column now, and the doors that
move a row move the column with it. This is the safety net under that: a read of the
rows themselves, for the case where a write went in through the ORM, a deploy landed
between two versions of the rules, or somebody wants to know whether the site is
lying about a thread.

Only a number that disagrees with the rows is written, so a second run over the same
data changes nothing.
"""

from django.core.management.base import BaseCommand

from apps.comments import tallies


class Command(BaseCommand):
    help = ('Recount Post.comment_count, PostMedia.comment_count and Comment.reply_count '
            'from the comments that are live and reachable, and rewrite only the rows '
            'whose number disagrees.')

    def add_arguments(self, parser):
        parser.add_argument('--post', type=int, nargs='*', default=None,
                            help='Heal these posts only, by id.')
        parser.add_argument('--chunk', type=int, default=500,
                            help='How many posts one pass covers (default 500).')

    def handle(self, *args, **options):
        if options['post']:
            moved = tallies.reconcile(options['post'])
            checked = len(set(options['post']))
        else:
            moved = tallies.reconcile_all(chunk=options['chunk'])
            checked = moved.pop('checked')
        self.stdout.write(self.style.SUCCESS(
            f'{checked} post(s) read. Rewrote {moved["posts"]} thread count(s), '
            f'{moved["photos"]} picture count(s) and {moved["replies"]} reply count(s).'
        ))
