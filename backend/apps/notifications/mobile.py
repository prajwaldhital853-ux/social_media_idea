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
from django.core.cache import cache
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

# The card's own picture, hosted by the site: a square grey plate carrying the whole
# wordmark. A card drawn by the phone itself takes no large icon from the app's
# bundle, so this is the one field that puts a mark on it. Fetched by the phone when
# the card is drawn, so it costs nothing until a card is on a shade.
LOGO_IMAGE = 'https://exposing.online/notification-badge.png'

# iOS shows a card's buttons only when the app declared that group of buttons
# ahead of time under this name, which is what the app's category registration is.
CATEGORY = 'exposing-message'

# Expo's one ticket error that means the phone is gone rather than busy: the
# member cleared the app or its data, so the token belongs to no build any more.
GONE = 'DeviceNotRegistered'

# A batch that mixes builds is refused whole, and the split that follows can still
# leave a phone unanswered. That is Expo being full, so it is neither a success nor
# a strike against the phone.
MIXED = 'PUSH_TOO_MANY_EXPERIENCE_IDS'
UNANSWERED = 'unanswered'

# A run of messages from one person is one conversation, not twenty cards. The first
# card of a burst is heard; every message after it inside the window still goes out,
# on the same tag, so the phone swaps the card for the newest line without a sound
# and without a second buzz. Swallowing the folded message instead would leave the
# old card standing there with the stale line on it, which is what the member saw.
FOLD_SECONDS = 45


def _folded(recipient_id, tag):
    """Whether a card for this same thread went out only moments ago.

    Only a chat burst folds: a follow and a comment on the same post are two different
    things waiting, and a member who reads three new bell items wants three cards.
    A folded message is not stopped — it goes out on the quiet channel, where the tag
    does the replacing (see `_message`).
    """
    if not tag.startswith('message:'):
        return False
    return not cache.add(f'mpush:{recipient_id}:{tag}', 1, FOLD_SECONDS)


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
        folded = _folded(row.recipient_id, card.get('tag') or '')
    except Exception:
        logger.exception('Could not build a phone notification')
        return
    _fan_out(row, card, folded)


def _fan_out(row, card, folded=False):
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
            messages = [_message(dev, card, data, badge, folded) for dev in chunk]
            _deliver_chunk(chunk, messages)
    except Exception:
        logger.exception('Could not deliver a phone notification')


def _message(dev, card, data, badge, folded=False):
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

    The Android card is written twice on purpose: once at the top of the message and once
    inside `data`. A message with only `data` is handed to the app, which reads `title`,
    `message`, `channelId` and `categoryId` off it and bolts the Reply and Mark-as-read
    buttons on — and an app the member swiped away is not handed anything, because Android
    will not wake a stopped app for a message with no card of its own. That is the card that
    never arrived. A message carrying a title and a body at the top is drawn by the phone's
    own push service whatever the app is doing, so it lands on the shade even when Exposing
    is gone; when the app is still alive the top of the message is not drawn and the copy in
    `data` is, which is the one with buttons. Both halves carry the same tag, so the phone is
    holding one card for a thread either way. iOS wants its alert at the top of the message.

    The top half is not decoration and must not be taken out to buy the buttons. On
    2026-12-06 it was, on the theory that the library's own service draws the `data` copy
    before any JavaScript runs. Measured on the owner's phone: Expo took every message, no
    ticket failed, nothing was logged against a single send, and no card appeared. A card
    that never lands cannot be answered, folded or restyled, so the alert stays at the top
    and the buttons wait for a phone that is still holding the app.

    A folded message rides the same shape but goes out silent: the tag names the card that
    is already on the shade, the phone swaps its words for the newest line, and the quiet
    channel keeps the burst to one buzz instead of one per message.
    """
    silent = not dev.sound or folded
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
            'badge': badge,
            'categoryId': CATEGORY if card.get('actions') else None,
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
    })
    if not silent:
        presented['sound'] = 'default'
    if card.get('actions'):
        presented['categoryId'] = CATEGORY
    return {
        'to': dev.token,
        'title': title,
        'body': body[:300],
        'data': presented,
        'ttl': TTL_SECONDS,
        'priority': 'high',
        'tag': tag,
        'collapseId': tag,
        # Every field below is a documented top-level field of an Expo message. An
        # `android` block by the same names is not: earlier sends carried one and the
        # service read none of it, so a card drawn while the app was closed took its
        # channel from the manifest default and a member who switched the chime off
        # still heard it. `sound` stays off this block on purpose: Android takes it
        # from the channel.
        'channelId': channel,
        'categoryId': CATEGORY if card.get('actions') else None,
        'richContent': {'image': LOGO_IMAGE},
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
        if ticket.get('status') == UNANSWERED:
            continue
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
    """The one POST a batch costs, split by build when Expo asks for it.

    Only tickets are read here, not receipts: a ticket says the token is real,
    which is the one thing worth forgetting a phone over, and it costs nothing.

    The body is the array itself. Expo's v2 door takes either one message object or
    a list of them, and a wrapped `{"messages": [...]}` is refused outright with a
    validation error, so every card would die in this function without a phone
    hearing a word of it.

    A member who still holds an older install has phones filed under two projects,
    and Expo refuses the entire POST rather than delivering the half it can
    (`PUSH_TOO_MANY_EXPERIENCE_IDS`). Without the split below one stale row silences
    every notification for that member, which is what happened on 2026-12-07: the
    bell filled, the web tray filled, and no phone woke.
    """
    reply = _send(messages)
    projects = _mixed_projects(reply)
    if projects is None:
        return reply
    if len(messages) < 2:
        return None
    return _post_by_project(messages, projects)


def _send(messages):
    """One POST to Expo. A refusal comes back with its reason, not just its status."""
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
        reply = _json(err.read())
        logger.warning('push: the Expo service refused the batch (%s): %s', err.code, _reason(reply))
        # A batch that mixes builds is the one refusal worth acting on, so its body
        # goes back to `_post`, which carries the project list needed to split it.
        return reply if _mixed_projects(reply) is not None else None
    except Exception:
        logger.exception('The Expo push service could not be reached')
        return None


def _json(text):
    try:
        return json.loads(text or '{}')
    except ValueError:
        return None


def _reason(reply):
    issues = (reply or {}).get('errors') or []
    return str((issues[0].get('message') if issues else 'no reason given'))[:200]


def _mixed_projects(reply):
    """The project list from a mixed-batch refusal, or None when that is not it."""
    for issue in (reply or {}).get('errors') or []:
        if issue.get('code') == MIXED:
            return issue.get('details') or {}
    return None


def _post_by_project(messages, projects):
    """Re-post each build's phones on its own, keeping the tickets in order.

    The refusal already names which token belongs to which project, so the split
    costs one POST per build a member holds rather than a lookup per phone.
    """
    owner = {token: project for project, tokens in projects.items() for token in tokens}
    groups = {}
    for index, message in enumerate(messages):
        groups.setdefault(owner.get(message.get('to')) or 'unknown', []).append(index)
    tickets = [None] * len(messages)
    for project, rows in groups.items():
        reply = _send([messages[index] for index in rows])
        got = (reply or {}).get('data') or []
        if len(got) != len(rows):
            logger.warning('push: the %s half of a mixed batch answered %d tickets for %d phones',
                           project, len(got), len(rows))
        for index, ticket in zip(rows, got):
            tickets[index] = ticket
    for index, ticket in enumerate(tickets):
        if ticket is None:
            tickets[index] = {'status': UNANSWERED}
    return {'data': tickets}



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
