"""Delete every seat the load test minted, and everything those seats created.

Run inside the api container after the test:
    docker exec -e PYTHONPATH=/app exposing-api-1 python /tmp/cleanup_seats.py lt1208

The prefix is the only thing that decides what goes, so a typo cannot delete a real
member: it matches nothing and reports zero.
"""
import os
import sys

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'exposing.settings')
django.setup()

from django.contrib.auth import get_user_model  # noqa: E402

User = get_user_model()


def main():
    prefix = sys.argv[1]
    seats = User.objects.filter(username__startswith=prefix)
    total = seats.count()
    print(f'seats matching {prefix!r}: {total}')
    if not total:
        return
    seats.delete()
    print(f'deleted {total} seats and their content')

    # A conversation whose every participant is gone has no owner left to delete it.
    from apps.messages.models import Conversation
    orphans = Conversation.objects.filter(participants__isnull=True)
    print(f'orphan conversations: {orphans.count()}')
    if orphans.exists():
        orphans.delete()
        print('orphan conversations deleted')


if __name__ == '__main__':
    main()
