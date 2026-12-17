import json
import time
import urllib.request

from django.conf import settings
from apps.notifications.models import PushDevice
from apps.notifications import mobile

for pk in (19,):
    dev = PushDevice.objects.get(id=pk)
    data = {
        'url': '', 'kind': 'message', 'target_type': 'chat', 'target_id': '',
        'handle': 'prajwal', 'note': 0, 'unread': 1, 'icon': '', 'actions': [], 'read': '',
    }
    card = {
        'title': 'Expo probe 5',
        'body': 'this one is the new apk on the new expo project',
        'tag': 'probe:new-project',
    }
    msg = mobile._message(dev, card, data, 1)
    reply = mobile._post([msg])
    print('device', pk, dev.user.username, dev.token[:24] + '...')
    print('ticket:', json.dumps(reply)[:500])
    ids = [t.get('id') for t in (reply or {}).get('data') or [] if t.get('id')]
    if ids:
        time.sleep(6)
        req = urllib.request.Request(
            'https://exp.host/--/api/v2/push/getReceipts',
            data=json.dumps({'ids': ids}).encode(),
            headers={'content-type': 'application/json',
                     'authorization': 'Bearer ' + (settings.EXPO_PUSH_TOKEN or '')},
        )
        with urllib.request.urlopen(req, timeout=20) as r:
            print('receipts:', json.dumps(json.loads(r.read().decode()))[:600])
