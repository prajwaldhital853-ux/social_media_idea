import json
import re
import urllib.error
import urllib.request

from django.conf import settings

from apps.notifications import mobile, push
from apps.notifications.models import Notification, PushDevice

dev = PushDevice.objects.order_by('-created_at').first()
print('phone:', dev.pk, dev.user.username, dev.platform, 'sound' if dev.sound else 'quiet')
row = (
    Notification.objects
    .select_related('actor', 'recipient', 'actor__profile', 'recipient__profile')
    .filter(recipient_id=dev.user_id)
    .exclude(kind__in=push.QUIET)
    .order_by('-created_at')
    .first()
)
if row is None:
    print('no non-quiet bell row for this member at all')
    rows = list(Notification.objects.filter(recipient_id=dev.user_id)
                .order_by('-created_at').values_list('kind', 'created_at')[:8])
    print('its newest rows:', rows)
    raise SystemExit

print('row:', row.pk, row.kind, row.target_type, row.created_at)
card = push._payload(row)
print('card keys:', sorted(card))
print('card:', json.dumps({k: (v[:60] if isinstance(v, str) else v) for k, v in card.items()}, default=str)[:600])


def spy(messages):
    for m in messages:
        m2 = dict(m)
        m2['to'] = re.sub(r'\[([A-Za-z0-9_-]{6})[^\]]*\]', r'[\1...', str(m2.get('to', '')))
        print('message:', json.dumps(m2, default=str)[:900])
    body = json.dumps(messages).encode('utf-8')
    req = urllib.request.Request(
        mobile.SEND_URL, data=body,
        headers={'Content-Type': 'application/json', 'Accept': 'application/json',
                 'Authorization': f'Bearer {settings.EXPO_PUSH_TOKEN}'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as reply:
            print('HTTP', reply.status, reply.read()[:500].decode())
    except urllib.error.HTTPError as err:
        print('HTTP', err.code, err.read()[:900].decode())
    return None


mobile._post = spy
mobile._fan_out(row, card)
