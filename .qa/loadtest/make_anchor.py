"""Create the anchor post every load-test write targets, owned by a test seat.

Run inside the api container after mint_seats.py:
    docker exec exposing-api-1 python /tmp/make_anchor.py /tmp/seats.json
"""
import json
import os
import sys

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'exposing.settings')
django.setup()

from apps.posts.models import Post  # noqa: E402


def main():
    path = sys.argv[1]
    with open(path) as handle:
        seats = json.load(handle)
    from django.contrib.auth import get_user_model
    User = get_user_model()
    user = User.objects.get(username=seats[0]['username'])
    post = Post.objects.create(author=user, text='loadtest anchor post', audience='public')
    seats_path = path.replace('.json', '.anchor.json')
    with open(seats_path, 'w') as handle:
        json.dump({'anchor': post.pk, 'seats': seats}, handle)
    print(f'anchor post {post.pk} by {user.username} -> {seats_path}')


if __name__ == '__main__':
    main()
