"""Wake a browser that has Exposing open nowhere.

Web Push is the browser's own protocol, with no vendor in the middle: the
member's browser hands us an address at its push service, this server encrypts a
card for that browser alone and POSTs it there, and the service worker draws it
whether the tab is in the background, closed, or the page was never reopened.
That is why this does not wait on the Firebase setup the mobile app needs — the
phone and the browser are two different doors, and only one of them is here.

VAPID is the key pair that proves this server may write to those addresses. It
is generated once (`python manage.py pushkeys`) and lives in the environment.
With no key set, every function here does nothing at all and the bell keeps
working on its own, which is what a development database should get.
"""

import base64
import json
import logging
import threading
import time
from urllib.parse import urljoin, urlparse

from django.conf import settings
from django.db import connections

from .models import Notification, PushSubscription

logger = logging.getLogger(__name__)

# A bell row is not the same thing as a wake-up. Likes and reactions arrive by
# the dozen on one photo, and a browser that buzzed for each one is switched off
# at the operating system within a week — taking the messages down with it. The
# badge still counts them; they simply do not make noise.
QUIET = {'like', 'reaction'}

# A card that lands after the member already read the row in another tab is a
# surprise, not a reminder. One hour is the honest window for "still news", and
# it is also what lets a phone that was offline catch up when it comes back.
TTL_SECONDS = 3600

# The push service is a third party on the path. It gets a short leash: a request
# that hangs must not hold the thread that is telling everyone else.
SEND_TIMEOUT = 10

# Refusals this many deep mean the address is dead rather than the service being
# busy, and the row stops being worth signing for.
GIVE_UP_AFTER = 12

# How many of a sender's newest lines one card carries. The card shares a tag with
# the last one from the same person, so the sixth message pushes the first off the
# top and a burst reads as the tail of a conversation instead of a wall of buzzes.
PREVIEW_LINES = 5
PREVIEW_WIDTH = 90


def _public_ok():
    """Whether the public half is something a browser can be handed.

    This value goes straight into `pushManager.subscribe`, and one character out
    of place makes the browser throw before it ever files its address — which took
    the whole web-push door down on the box whose env row carried a stray quote on
    the end. A key that no browser accepts is no key, so the switch reads off
    instead of lighting over an address that can never be written to.
    """
    value = str(settings.VAPID_PUBLIC_KEY or '').strip()
    try:
        raw = base64.urlsafe_b64decode(value + '=')
    except ValueError:
        return False
    return len(raw) == 65 and raw[0] == 4


def configured():
    """Both halves of the pair, or none of it. A key set in only one place is a
    server that subscribes browsers it can never write to."""
    return bool(settings.VAPID_PRIVATE_KEY and _public_ok())


def public_key():
    return str(settings.VAPID_PUBLIC_KEY or '').strip() if configured() else ''


def normalize_origin(value):
    """`scheme://host[:port]` off whatever a header or a setting handed over.

    A browser sends the page address with a trailing slash in some builds and
    without it in others, and a setting written by hand gets one. The comparison
    below is exact, so everything is cut to the same shape first.
    """
    link = str(value or '').strip().rstrip('/')
    parsed = urlparse(link)
    if not parsed.scheme or not parsed.netloc:
        return ''
    return f'{parsed.scheme}://{parsed.netloc}'


def allowed_origins():
    """The addresses a card is worth sealing for.

    The push endpoint names the browser's push service, never our site, so the
    only record of which Exposing a worker was filed under is the row written at
    subscribe time. A card sent to an address from a retired domain still lights
    up a browser, still prints the dead site as its source and still opens a
    build nobody maintains — so it is not sent, and the row goes.

    A development box gets its own page addresses for free, because the file
    under test is the one the operator is looking at.
    """
    origins = {normalize_origin(settings.SITE_URL)}
    for item in settings.PUSH_ORIGINS:
        origins.add(normalize_origin(item))
    # The desk files its browsers from an origin of its own, named from the deploy
    # row nginx already requires, so an override of the list above can never shut
    # the console's switch off by omission.
    origins.add(normalize_origin(settings.ADMIN_URL))
    if settings.DEBUG:
        for item in settings.WS_ORIGINS:
            origins.add(normalize_origin(item))
        # The console's dev port gets the same free pass the member app's does.
        origins.add('http://localhost:3002')
        origins.add('http://127.0.0.1:3002')
    origins.discard('')
    return origins


def origin_of(request):
    """Which address the browser was standing on when it handed the endpoint over.

    `Origin` is the browser's own word and cannot be set from a script, so it
    comes first; a plain same-origin fetch from an older engine leaves it out, and
    then the referer names the page. Both missing is a client that is not a
    browser, and the site address is the only honest answer left.
    """
    for header in ('HTTP_ORIGIN', 'HTTP_REFERER'):
        origin = normalize_origin(request.META.get(header))
        if origin:
            return origin
    return normalize_origin(settings.SITE_URL)


def serves(origin):
    return origin in allowed_origins()


def queue(row_pk):
    """Hand one bell row to the push thread. Never fails the write that made it.

    Called from `transaction.on_commit`, so the row is visible to the thread
    before it starts: a push fired straight after `create()` can lose the race
    with an outer transaction that has not committed, or is about to roll back.
    """
    if not configured():
        return
    thread = threading.Thread(target=_deliver, args=(row_pk,), daemon=True)
    thread.start()


def queue_card(recipient_id, payload):
    """Write one finished card to every browser that seat has filed."""
    if not configured() or not recipient_id:
        return
    thread = threading.Thread(target=_fan_out, args=(recipient_id, payload), daemon=True)
    thread.start()


def _fan_out(recipient_id, payload):
    try:
        # A thread must not inherit the request's connection: the request
        # returns and puts it back in the pool while this is still holding it.
        connections.close_all()
        rows = list(PushSubscription.objects.filter(user_id=recipient_id))
        keep = allowed_origins()
        subs = [row for row in rows if row.origin in keep]
        stale = [row for row in rows if row.origin not in keep]
        # Silence is the reason a card that never arrived could not be traced:
        # "the switch is on" says nothing about whose browser the server holds.
        if not rows:
            logger.warning('push: nobody holds a filed browser for account %s', recipient_id)
            return
        if stale:
            # Dropping the row is what sends the member to the live address: the
            # site re-files this same browser on the next load, under the origin
            # it was opened from, and from then the card reads correctly.
            gone = PushSubscription.objects.filter(pk__in=[row.pk for row in stale]).delete()[0]
            logger.warning(
                'push: %d browser(s) for account %s were filed outside the live addresses (%s) and dropped',
                gone, recipient_id, ' '.join(sorted(r.origin or 'unknown' for r in stale))[:200],
            )
        if not subs:
            logger.warning('push: no filed browser left for account %s after the origin check', recipient_id)
            return
        for sub in subs:
            _send(sub, payload)
        logger.warning('push: card for account %s handed to %d browser(s)', recipient_id, len(subs))
    except Exception:
        logger.exception('Could not deliver a push notification')


def _name(user):
    if user is None:
        return 'Exposing'
    profile = getattr(user, 'profile', None)
    return (getattr(profile, 'display_name', '') or user.username) if profile else user.username


def _absolute(value):
    """A card image is fetched by the operating system, not by the page, so a
    root-relative avatar path has no site to be relative to and must arrive whole."""
    link = str(value or '')
    if not link:
        return ''
    if link.startswith('http'):
        return link
    try:
        return urljoin(settings.SITE_URL.rstrip('/') + '/', link)
    except ValueError:
        return ''


def _preview_on(user):
    profile = getattr(user, 'profile', None)
    return bool(getattr(profile, 'notify_message_preview', True))


def _latest_words(recipient, actor, conversation=None):
    """What the sender last wrote, oldest line first, empty when they wrote nothing.

    Read off the thread instead of the bell row: that row is deliberately one per
    conversation and carries the sender's name, never the message.

    A room's card names its own row, because two people who share a bed and a group
    have two threads between them and the words belong to whichever one rang.
    """
    from apps.messages.models import Conversation

    if conversation is None:
        conversation = (
            Conversation.objects.filter(participants=recipient, kind=Conversation.Kind.DIRECT)
            .filter(participants=actor)
            .first()
        )
    if conversation is None:
        return []
    rows = list(
        conversation.messages.filter(sender=actor)
        .order_by('-created_at', '-pk')
        .values_list('text', flat=True)[:PREVIEW_LINES]
    )
    return [str(line).strip()[:PREVIEW_WIDTH] for line in reversed(rows) if str(line or '').strip()]


def _message_card(row):
    """A chat card: who wrote, what they said, and the two taps the reader wants.

    The receiver decides how much of their own inbox a stranger's lock screen
    shows, so the words are quoted only while their switch is on; with it off the
    card says a message arrived and lets the thread be read in the app.

    A room's card opens the room, not the sender's DM. Nothing is passed to the
    worker's mark-read hop for it, because that door is a pair's: arriving in the
    group is what reads it, and the thread clears its own bell when it opens.
    """
    from apps.messages.models import Conversation

    name = _name(row.actor)
    preview = _preview_on(row.recipient)
    room = None
    if row.target_type == 'group' and str(row.target_id or '').isdigit():
        room = Conversation.objects.filter(
            pk=int(row.target_id), kind=Conversation.Kind.GROUP, participants=row.recipient,
        ).first()
    lines = _latest_words(row.recipient, row.actor, room) if preview else []
    username = row.actor.username
    group_name = (room.name if room is not None else '') or ''
    return {
        'title': (group_name or name)[:60],
        'body': '\n'.join(lines) if lines else (row.text or f'{name} sent you a message.')[:300],
        'tag': (f'message:g{room.pk}:{row.actor.pk}' if room is not None else f'message:{row.actor.pk}')[:120],
        'renotify': True,
        # Straight to the thread, so the tap lands where the answer is typed rather
        # than on a bell row that would then send the reader there anyway. Opening
        # the thread marks the row read, so the tray clears behind the card.
        'url': (f'/messages/g/{room.pk}' if room is not None else f'/messages/{username}'),
        'icon': _absolute(getattr(getattr(row.actor, 'profile', None), 'avatar_url', '')),
        'actions': [
            {'action': 'reply', 'title': 'Reply'},
            {'action': 'read', 'title': 'Mark as read'},
        ],
        # Whose thread the card belongs to, so a worker can clear the bell without
        # a page load. It is a username and nothing else: no token rides a card,
        # because the push service is a third party holding the sealed bytes.
        'read': '' if room is not None else username,
    }


def _payload(row):
    """The card the operating system draws. A link and a sentence — never a secret."""
    if row.kind == 'message' and row.actor_id:
        return _message_card(row)
    return {
        'title': _name(row.actor)[:60],
        'body': (row.text or 'Something new is waiting for you on Exposing.')[:180],
        # One card per conversation or per post, so the tenth message replaces
        # the ninth instead of stacking a pile on the same thread.
        'tag': f'{row.kind}:{row.target_type or "bell"}:{row.target_id or row.pk}'[:120],
        # A tagged card that replaces another is silent unless it asks to be
        # heard again, so without this the second message in a thread arrives as
        # a ghost — the card swaps, no buzz.
        'renotify': True,
        # The bell row's own page: it marks itself read, shows the warning or
        # comment it came from, and needs no route table kept in step with this.
        'url': f'/notifications/{row.pk}',
    }


def notice_card(notice):
    """The staff bell's own card. It lands on the console's desk, not on a page
    only a member has, because the href was written with the notice."""
    return {
        'title': 'Exposing staff',
        'body': (notice.text or 'Something needs a decision.')[:180],
        # One card per notice, so a second report does not silently swallow the
        # first one's card the way a shared tag would.
        'tag': f'staff:{notice.kind}:{notice.pk}'[:120],
        'renotify': True,
        'url': notice.href or '/overview',
    }


def _deliver(row_pk):
    try:
        # A thread must not inherit the request's connection: the request
        # returns and puts it back in the pool while this is still holding it.
        connections.close_all()
        row = (
            Notification.objects
            .select_related('actor', 'recipient', 'actor__profile', 'recipient__profile')
            .filter(pk=row_pk)
            .first()
        )
        if row is None or row.kind in QUIET:
            return
    except Exception:
        logger.exception('Could not deliver a push notification')
        return
    _fan_out(row.recipient_id, _payload(row))


def _send(sub, payload):
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            subscription_info={
                'endpoint': sub.endpoint,
                'keys': {'p256dh': sub.p256dh, 'auth': sub.auth},
            },
            data=json.dumps(payload),
            vapid_private_key=settings.VAPID_PRIVATE_KEY,
            vapid_claims={'sub': f'mailto:{settings.VAPID_CLAIMS_EMAIL}'},
            ttl=TTL_SECONDS,
            timeout=SEND_TIMEOUT,
            headers={'Urgency': 'high'},
        )
        if sub.fails:
            PushSubscription.objects.filter(pk=sub.pk).update(fails=0)
    except WebPushException as err:
        code = getattr(err.response, 'status_code', 0)
        if code in (400, 404, 410):
            # The push service is saying this address is gone or was never well
            # formed: the member cleared site data, unsubscribed, or the keys
            # stopped matching the browser. Keeping the row would mean signing
            # letters forever for a device that will never read them.
            logger.warning('push: %s is gone (%s); dropping the address', sub.endpoint[:64], code)
            PushSubscription.objects.filter(pk=sub.pk).delete()
        else:
            # 402, 429 and every 5xx are our problem or the service's, not the
            # browser's. A transient refusal must not delete a live subscription.
            logger.warning('push: the service refused %s (%s); counting a failure', sub.endpoint[:64], code or 'no status')
            _count_failure(sub)
    except Exception:
        logger.exception('The push service could not be reached')


def _count_failure(sub):
    PushSubscription.objects.filter(pk=sub.pk).update(fails=sub.fails + 1)
    if sub.fails + 1 >= GIVE_UP_AFTER:
        PushSubscription.objects.filter(pk=sub.pk).delete()
