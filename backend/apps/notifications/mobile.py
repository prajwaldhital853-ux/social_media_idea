"""Wake a phone that has the app closed.

A card for a phone goes out through the Expo push service rather than straight to
Firebase and Apple: one POST carries both platforms, the two vendor credentials
live in the build service and never on this server, and the words written on the
card are the ones `push.py` already writes for a browser. So the phone and the
browser stay in step by construction — one preview switch, one set of quiet
kinds, one sentence per event.

The app hands back a token only after the member grants the operating system's
notification permission, so a phone that was never asked holds no row and nothing
here buzzes for it. With `EXPO_PUSH_ENABLED=0` even an asked phone stays quiet,
which is the switch a development database wants.
"""

import json
import logging
import threading
import urllib.error
import urllib.request

from django.conf import settings
from django.db import connections

from . import push
from .models import Notification, PushDevice
from .push import GIVE_UP_AFTER, SEND_TIMEOUT, TTL_SECONDS

logger = logging.getLogger(__name__)

SEND_URL = 'https://exp.host/--/api/v2/push/send'

# Expo takes a hundred messages per POST. One member is a phone or two, so this
# only ever matters for a fan-out that grew past a household.
BATCH = 100

# Android draws a card's sound, light and importance off a channel the app made on
# first run, not off the message: a card naming a channel the phone never built
# arrives without a noise. Two channels exist because a channel's sound cannot be
# changed once the phone has it — the member's switch moves the card to the quiet
# one rather than editing a channel that would ignore the edit. Kept in step with
# `native/lib/push.ts`.
CHANNEL = 'exposing'
QUIET_CHANNEL = 'exposing-quiet'

# iOS shows a card's buttons only when the app declared that group of buttons
# ahead of time under this name, which is what the app's category registration is.
CATEGORY = 'exposing-message'

# Expo's one ticket error that means the phone is gone rather than busy: the
# member cleared the app or its data, so the token belongs to no build any more.
GONE = 'DeviceNotRegistered'


def configured():
    """Whether this server may write to the Expo service at all.

    Unlike VAPID, sending needs no secret of ours: Expo accepts an unauthenticated
    POST, and only a project that wants a higher ceiling adds an access token. So
    this switch exists to keep an app from asking for a permission that would then
    be answered by silence, not to unlock a key.
    """
    return bool(settings.EXPO_PUSH_ENABLED)


def queue(row_pk):
    """Hand one bell row to the phone thread. Never fails the write that made it.

    The card is built inside the thread, off the row: the words of a chat card are
    read off the thread rather than the bell, and a thread still has them while a
    row that was already trimmed away does not.
    """
    if not configured():
        return
    thread = threading.Thread(target=_deliver, args=(row_pk,), daemon=True)
    thread.start()


def _deliver(row_pk):
    try:
        # A thread must not inherit the request's connection: the request returns
        # and puts it back in the pool while this is still holding it.
        connections.close_all()
        row = (
            Notification.objects
            .select_related('actor', 'recipient', 'actor__profile', 'recipient__profile')
            .filter(pk=row_pk)
            .first()
        )
        # The same kinds that make no noise in a browser make none on a lock
        # screen, and for the same reason: a like arrives by the dozen.
        if row is None or row.kind in push.QUIET:
            return
        card = push._payload(row)
    except Exception:
        logger.exception('Could not build a phone notification')
        return
    _fan_out(row, card)


def _fan_out(row, card):
    badge = 0
    try:
        devices = list(PushDevice.objects.filter(user_id=row.recipient_id))
        # A member who never installed the app is the normal case, not a fault, so
        # an empty list is not logged the way an empty browser tray is.
        if not devices:
            return
        badge = Notification.objects.filter(
            recipient_id=row.recipient_id, read_at__isnull=True,
        ).count()
        # The bell row's own address, so a tap lands where the browser's tap would:
        # a thread for a message, the notice page for a warning. The app routes off
        # `kind`/`target_type` and needs `url` only for what it does not carry.
        data = {
            'url': card.get('url') or '',
            'kind': row.kind,
            'target_type': row.target_type,
            'target_id': str(row.target_id or ''),
            'handle': row.actor.username if row.actor_id else '',
            'note': row.pk,
            'unread': badge,
            'icon': card.get('icon') or '',
            'actions': card.get('actions') or [],
            'read': card.get('read') or '',
        }
        for start in range(0, len(devices), BATCH):
            chunk = devices[start:start + BATCH]
            messages = [_message(dev, card, data, badge) for dev in chunk]
            _deliver_chunk(chunk, messages)
    except Exception:
        logger.exception('Could not deliver a phone notification')


def _message(dev, card, data, badge):
    """One Expo message: the browser's card, dressed for the operating system.

    `tag` goes at the top of the message, not inside `android`, because that is where the push
    service reads it: a card whose tag is already on the shade is replaced by the new one, which
    is the messenger shape the owner asked for. A kept tag also means one live card per thread
    rather than a pile, so the fifth message does not become five buzzes over the same two lines.

    `collapseId` is the same idea before delivery: messages that never reached a switched-off
    phone collapse into one, and it is the same tag the browser already groups by.

    The body is the newest line only. The browser's card carries the sender's last few lines,
    which reads well in a web tray and badly as a phone card, where the reader wants the one
    message that just arrived.

    The Android card is written once, inside `data`, and nothing at the top of the message.
    A title and a body up there turn the message into a card of its own, and the phone's push
    service then draws it itself whenever the app is not on screen: that drawing has no way to
    carry the Reply box, and it is given a fresh number every time, so a thread becomes one new
    card per message instead of one live card that updates. Writing the card only in `data`
    hands it to the app's own builder, which reads `tag` (so the next message from the same
    person replaces the card on the shade, and a swipe-away clears it for a new one), the
    `categoryId` (the Reply and Mark-as-read buttons) and the `channelId` (the sound). Nothing
    is lost when the app is closed: the builder runs in the phone's own service before any
    JavaScript, and if the app never answers in three seconds the library shows the card with
    its banner, list, sound and badge anyway. iOS wants its alert at the top of the message.
    """
    silent = not dev.sound
    body = (card.get('body') or '').split('\n')[-1]
    title = card.get('title') or 'Exposing'
    tag = (card.get('tag') or f'bell:{data["note"]}')[:120]
    channel = QUIET_CHANNEL if silent else CHANNEL
    if (dev.platform or 'android') == 'ios':
        return {
            'to': dev.token,
            'title': title,
            'body': body[:300],
            'data': data,
            'ttl': TTL_SECONDS,
            'priority': 'high',
            'tag': tag,
            'collapseId': tag,
            'sound': None if silent else 'default',
            'ios': {
                'sound': None if silent else 'default',
                'badge': badge,
                'categoryIdentifier': CATEGORY if card.get('actions') else None,
            },
        }
    presented = dict(data)
    presented.update({
        'title': title,
        'message': body[:300],
        'channelId': channel,
        'badge': str(badge),
        'tag': tag,
        # Long-pressing the card says "3 new messages" rather than "1".
        'notificationCount': str(badge),
        'sticky': 'false',
    })
    if not silent:
        presented['sound'] = 'default'
    if card.get('actions'):
        presented['categoryId'] = CATEGORY
    return {
        'to': dev.token,
        'data': presented,
        'ttl': TTL_SECONDS,
        'priority': 'high',
        'collapseId': tag,
        # The channel is what the phone's own drawing has to be told: it carries the
        # sound, the buzz and the importance, and a card naming no channel lands on the
        # default one, which a member who switched the chime off would still hear.
        # `sound` is left out of this block because Android takes it from the channel and
        # the field itself wants a bundled file, not the word `default`.
        # `title` and `body` are deliberately absent above: see the note in this function's
        # docstring. With them the phone draws a buttonless card of its own and every
        # message becomes a new one, which is the shape the owner asked to have taken back.
        'android': {
            'channelId': channel,
            'tag': tag,
            'collapseKey': tag,
            'priority': 'high',
            'notificationCount': badge,
            'sticky': False,
        },
    }


def _deliver_chunk(devices, messages):
    reply = _post(messages)
    if reply is None:
        return
    tickets = reply.get('data') or []
    if len(tickets) != len(devices):
        # Order is what pairs a ticket with a token. A reply that does not line up
        # is Expo's problem, and guessing would delete a live phone's row.
        logger.warning('push: Expo answered %d messages with %d tickets', len(devices), len(tickets))
        return
    for dev, ticket in zip(devices, tickets):
        if ticket.get('status') == 'ok':
            if dev.fails:
                PushDevice.objects.filter(pk=dev.pk).update(fails=0)
            continue
        if (ticket.get('details') or {}).get('error') == GONE:
            logger.warning('push: %s… is gone; dropping the phone', dev.token[:24])
            PushDevice.objects.filter(pk=dev.pk).delete()
        else:
            logger.warning(
                'push: Expo refused a phone (%s); counting a failure',
                (ticket.get('message') or 'no reason given')[:120],
            )
            _count_failure(dev)


def _post(messages):
    """The one POST a batch costs. A refusal is never a phone's fault.

    Only tickets are read here, not receipts: a ticket says the token is real,
    which is the one thing worth forgetting a phone over, and it costs nothing.

    The body is the array itself. Expo's v2 door takes either one message object or
    a list of them, and a wrapped `{"messages": [...]}` is refused outright with a
    validation error, so every card would die in this function without a phone
    hearing a word of it.
    """
    body = json.dumps(messages).encode('utf-8')
    headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    }
    if settings.EXPO_PUSH_TOKEN:
        headers['Authorization'] = f'Bearer {settings.EXPO_PUSH_TOKEN}'
    request = urllib.request.Request(SEND_URL, data=body, headers=headers, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=SEND_TIMEOUT) as response:
            return json.loads(response.read().decode('utf-8') or '{}')
    except urllib.error.HTTPError as err:
        # 400 and 413 mean the body we wrote is wrong, 429 and 5xx that Expo is
        # full. Neither is a reason to stop sending to a phone that works.
        logger.warning('push: the Expo service refused the batch (%s)', err.code)
        return None
    except Exception:
        logger.exception('The Expo push service could not be reached')
        return None


def _count_failure(dev):
    PushDevice.objects.filter(pk=dev.pk).update(fails=dev.fails + 1)
    if dev.fails + 1 >= GIVE_UP_AFTER:
        PushDevice.objects.filter(pk=dev.pk).delete()


def usable(token):
    """Whether a string is shaped like one of our builds' tokens.

    An Expo token is the only handle this server has on a phone, and it is the
    address the service will POST a card to, so a row is filed for a token that
    looks like one and nothing else. Anything wider would let a member file an
    arbitrary string here.
    """
    value = str(token or '')
    return value.startswith('ExponentPushToken[') and value.endswith(']') and len(value) <= 255
