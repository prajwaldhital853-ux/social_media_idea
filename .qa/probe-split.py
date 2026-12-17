import json
import re

from apps.notifications import mobile, push
from apps.notifications.models import Notification, PushDevice


def hide(text):
    return re.sub(r'ExponentPushToken\[([A-Za-z0-9_-]{6})[A-Za-z0-9_-]*\]', r'PUSH[\1...', str(text))


original = mobile._send


def spy(messages):
    reply = original(messages)
    print('POST for', len(messages), 'phones ->', hide(json.dumps(reply))[:420])
    return reply


mobile._send = spy

for dev in PushDevice.objects.order_by('-created_at')[:1]:
    row = (
        Notification.objects
        .select_related('actor', 'recipient', 'actor__profile', 'recipient__profile')
        .filter(recipient_id=dev.user_id)
        .exclude(kind__in=push.QUIET)
        .order_by('-created_at')
        .first()
    )
    print('phone', dev.pk, dev.user.username, 'row', row.pk, row.kind)
    mobile._fan_out(row, push._payload(row))

print('phones filed now:', PushDevice.objects.count(),
      'for this member:', PushDevice.objects.filter(user_id=row.recipient_id).count())
