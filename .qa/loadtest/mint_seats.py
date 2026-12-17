"""Mint throwaway member seats for a load test, and print their access tokens.

Run inside the api container:
    docker cp mint_seats.py exposing-api-1:/tmp/ && docker exec exposing-api-1 python /tmp/mint_seats.py 600 lt1234

Every seat is prefixed so the cleanup pass can find and delete exactly what the
test created. Nothing here touches signup, OTP or email, so no letter is sent and
no lockout ladder is armed.
"""
import json
import os
import sys

import django

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'exposing.settings')
django.setup()

from django.contrib.auth import get_user_model  # noqa: E402

from apps.accounts.auth import issue_access  # noqa: E402
from apps.profiles.models import Profile  # noqa: E402

User = get_user_model()


def main():
    count = int(sys.argv[1])
    stamp = sys.argv[2]
    out_path = sys.argv[3] if len(sys.argv) > 3 else '/tmp/seats.json'
    seats = []
    for i in range(count):
        username = f'lt{stamp}u{i}'
        user = User.objects.create_user(
            username=username,
            email=f'{username}@loadtest.invalid',
            password='Lt-Pass-9271',
        )
        user.email_verified = True
        user.country = 'Nepal'
        user.city = 'Kathmandu'
        user.save(update_fields=['email_verified', 'country', 'city'])
        Profile.objects.get_or_create(user=user, defaults={'display_name': f'Load {i}'})
        seats.append({'username': username, 'token': issue_access(user)})
    with open(out_path, 'w') as handle:
        json.dump(seats, handle)
    print(f'minted {len(seats)} seats -> {out_path}')


if __name__ == '__main__':
    main()
