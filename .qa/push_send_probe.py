"""Send one card through the same door mobile.py uses and read what Expo answers.

Reads the filed token straight out of the production database so the probe tests the
real address, then prints the ticket and, a few seconds later, the receipt. Nothing
here writes to the database.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

import psycopg


def token():
    home = os.path.expanduser('~')
    with open(os.path.join(home, '.config', 'neptech', 'secrets.md'), encoding='utf-8') as fh:
        for line in fh:
            if line.startswith('render_database_url_external:'):
                url = line.split(':', 1)[1].strip()
    with psycopg.connect(url, connect_timeout=15) as conn, conn.cursor() as cur:
        cur.execute('select token, user_id, sound, fails from notifications_pushdevice order by created_at desc limit 3')
        return cur.fetchall()


SEND = 'https://exp.host/--/api/v2/push/send'
RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts'


def post(url, body, access_token=''):
    headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Encoding': 'identity',
    }
    if access_token:
        headers['Authorization'] = f'Bearer {access_token}'
    request = urllib.request.Request(url, data=json.dumps(body).encode('utf-8'), headers=headers, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, json.loads(response.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as err:
        return err.code, json.loads(err.read().decode('utf-8') or '{}')
    except Exception as err:
        return 0, {'exception': f'{type(err).__name__}: {err}'}


rows = token()
print('devices on file:', [(r[0][:14] + '...', r[1], r[2], r[3]) for r in rows])
if not rows:
    sys.exit('nothing filed')

dev = rows[0][0]
message = {
    'to': dev,
    'title': 'Exposing',
    'body': 'Diagnostic card two: the exact shape the server builds.',
    'data': {'url': '/notifications', 'kind': 'system', 'target_type': '', 'target_id': '',
             'handle': '', 'note': 0, 'unread': 1, 'icon': '', 'actions': [],
             'read': ''},
    'ttl': 3600,
    'priority': 'high',
    'collapseId': 'message:1:2',
    'sound': 'default',
    'android': {'channelId': 'exposing', 'color': '#B63740', 'notificationCount': 1, 'sticky': False, 'tag': 'message:1:2'},
    'ios': {'sound': 'default', 'badge': 1, 'categoryIdentifier': 'exposing-message'},
}
access = (os.environ.get('EXPO_PUSH_TOKEN') or '').strip()
print('access token present:', bool(access))

status, reply = post(SEND, [message], access)
print('send http', status)
print('send reply', json.dumps(reply)[:900])

ids = [t.get('id') or t.get('ticketId') for t in (reply.get('data') or []) if (t.get('id') or t.get('ticketId'))]
if not ids:
    sys.exit('no ticket to follow')

for wait in (6, 12, 20):
    time.sleep(wait if wait == 6 else 6)
    code, got = post(RECEIPTS, {'ids': ids}, access)
    data = got.get('data') or {}
    print(f'receipt after ~{wait}s http', code, json.dumps(data)[:900])
    if data:
        break
