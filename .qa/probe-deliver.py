from apps.notifications import mobile
from apps.notifications.models import PushDevice

dev = PushDevice.objects.order_by('-created_at').first()
print('device:', dev.pk, dev.user.username, dev.token[:20] + '...')

card = {
    'title': 'Expo probe 11',
    'body': 'delivery on the new FCM credential',
    'tag': 'bell:probe-11',
}
data = {
    'url': '',
    'kind': 'message',
    'target_type': 'thread',
    'target_id': 'probe-11',
    'handle': 'world',
    'note': '0',
    'unread': 1,
    'icon': '',
    'actions': [],
    'read': '',
}
msg = mobile._message(dev, card, data, 1)
reply = mobile._post([msg])
print('send:', reply)

ids = [t.get('id') for t in (reply or {}).get('data', []) if t.get('id')]
if ids:
    import json
    import time
    import urllib.request
    from django.conf import settings

    for _ in range(6):
        time.sleep(4)
        req = urllib.request.Request(
            'https://exp.host/--/api/v2/push/getReceipts',
            data=json.dumps({'ids': ids}).encode(),
            headers={
                'content-type': 'application/json',
                'authorization': f'Bearer {settings.EXPO_PUSH_TOKEN}',
            },
        )
        with urllib.request.urlopen(req, timeout=30) as raw:
            got = json.loads(raw.read())
        rows = list((got.get('data') or {}).values())
        if rows:
            print('receipts:', json.dumps(rows)[:400])
            break
    else:
        print('receipts: none yet')

