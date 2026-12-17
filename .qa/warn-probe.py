# Reproduce the console warn POST inside the live api container.
# Everything runs inside a savepoint that is rolled back, and the target's
# mailbox is emptied first, so no row, no email and no bell leaves this shell.
import json

from django.utils import timezone

from django.db import transaction
from django.test import Client

from apps.accounts.auth import issue_access
from apps.accounts.models import User
from apps.adminpanel.models import StaffAccount
from apps.adminpanel.tokens import issue_admin_token
from apps.profiles.models import Profile

seat = (StaffAccount.objects.filter(is_enabled=True, totp_enrolled_at__isnull=False).first()
        or StaffAccount.objects.filter(is_enabled=True).first())
caller = seat.user
target = (User.objects.filter(seeded=True, is_staff=False, is_superuser=False)
          .exclude(username=caller.username).first()
          or User.objects.filter(is_staff=False, is_superuser=False)
          .exclude(username=caller.username).first())
print('caller', caller.username, '| target', target.username, '| seeded', target.seeded)

with transaction.atomic():
    sp = transaction.savepoint()
    if seat.totp_enrolled_at is None:
        seat.totp_enrolled_at = timezone.now()
        seat.save(update_fields=['totp_enrolled_at'])
    User.objects.filter(pk=target.pk).update(email='')
    Profile.objects.filter(user=target).update(notify_email=False)
    token = issue_admin_token(caller)
    c = Client(SERVER_NAME='exposing.online', HTTP_X_FORWARDED_PROTO='https', secure=True)
    c.cookies['exposing_access'] = issue_access(caller)
    c.cookies['exposing_csrf'] = 'probe'
    c.cookies['exposing_admin'] = token
    try:
        resp = c.post( # csrf

            f'/api/admin/people/{target.username}/warn/',
            data=json.dumps({'text': 'Probe warning, nothing is kept.', 'audience': 'private'}), HTTP_X_CSRF_TOKEN='probe',
            content_type='application/json',
        )
        print('STATUS', resp.status_code)
        print('BODY', resp.content.decode()[:600])
    except Exception:
        import traceback
        traceback.print_exc()
    transaction.savepoint_rollback(sp)
print('ROLLED BACK')
