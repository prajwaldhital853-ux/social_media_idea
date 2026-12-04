"""The DM thread socket: live messages, typing indicators and read receipts.

Cookies carry the same JWT the REST API uses, so the handshake is first-party
through the Next.js proxy. The in-memory layer keeps this single-process — when
the app ever scales out, the channel layer becomes Redis and nothing here moves.
"""

import asyncio

from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings
from django.utils import timezone

from apps.accounts.auth import decode_token
from apps.accounts.models import User

from .groups import room
from .presence import mark_watching, stop_watching


def _cookie_user(scope):
    raw = ''
    for name, value in scope.get('headers') or []:
        if name == b'cookie':
            raw = value.decode('latin-1')
            break
    parts = dict(p.split('=', 1) for p in raw.split('; ') if '=' in p)
    token = parts.get('exposing_access', '')
    if not token:
        return None
    try:
        payload = decode_token(token, 'access')
    except Exception:
        return None
    return User.objects.filter(pk=int(payload['sub']), is_active=True).first()


class ChatConsumer(AsyncJsonWebsocketConsumer):
    # Guards against one account pinning every slot (and the sockets behind it).
    sockets_per_user = {}

    async def connect(self):
        self.user = await asyncio.to_thread(_cookie_user, self.scope)
        if self.user is None or self.user.is_suspended:
            await self.close(code=4401)
            return
        username = self.scope['url_route']['kwargs']['username']
        self.other = await asyncio.to_thread(
            User.objects.filter(username=username, is_active=True).first
        )
        if not self.other or self.other.pk == self.user.pk:
            await self.close(code=4404)
            return
        held = self.sockets_per_user.get(self.user.pk, 0)
        if held >= settings.WS_SOCKETS_PER_USER:
            await self.close(code=4429)
            return
        self.sockets_per_user[self.user.pk] = held + 1
        lo, hi = sorted((self.user.pk, self.other.pk))
        self.group = f'chat.{lo}.{hi}'
        await self.channel_layer.group_add(self.group, self.channel_name)
        # The socket is a watcher too: while one is open the reader is here, and
        # a message that lands on this screen needs no bell to announce it.
        await asyncio.to_thread(mark_watching, self.user.pk, self.other.pk)
        await self.accept()
        await self.send_json({'kind': 'ready', 'thread': username})

    async def disconnect(self, code):
        if getattr(self, 'group', None):
            await self.channel_layer.group_discard(self.group, self.channel_name)
        if getattr(self, 'other', None):
            await asyncio.to_thread(stop_watching, self.user.pk, self.other.pk)
        held = self.sockets_per_user.get(getattr(self, 'user', None) and self.user.pk)
        if held is not None:
            if held <= 1:
                self.sockets_per_user.pop(self.user.pk, None)
            else:
                self.sockets_per_user[self.user.pk] = held - 1

    async def receive_json(self, content):
        # A burst of frames from one socket is either a broken client or abuse;
        # either way the socket stops being ours to serve.
        self.frames = getattr(self, 'frames', 0) + 1
        if self.frames > 120:
            await self.close(code=4429)
            return
        kind = content.get('type')
        if kind == 'ping':
            await self.send_json({'kind': 'pong'})
        elif kind == 'typing':
            await self.channel_layer.group_send(self.group, {
                'type': 'chat.typing', 'by': self.user.pk, 'name': self.user.username,
            })
        elif kind == 'read':
            count = await asyncio.to_thread(self._mark_read)
            await self.channel_layer.group_send(self.group, {
                'type': 'chat.read', 'by': self.user.pk, 'read': count,
            })

    def _mark_read(self):
        from apps.messages.models import Conversation
        # The socket is a pair's door: a room's readers are marked by the room's own
        # endpoint, because one member's read cannot answer for the rest of them.
        conversation = Conversation.objects.filter(
            kind=Conversation.Kind.DIRECT, participants=self.user).filter(participants=self.other).first()
        if not conversation:
            return 0
        conversation.messages.exclude(sender=self.user).filter(delivered_at__isnull=True).update(
            delivered_at=timezone.now())
        return conversation.messages.exclude(sender=self.user).filter(
            read_at__isnull=True).update(read_at=timezone.now())

    async def chat_message(self, event):
        await self.send_json({'kind': 'message', 'message': event['message']})

    async def chat_typing(self, event):
        if event['by'] != self.user.pk:
            # Both halves of the typer travel: the id is what a client files the beat
            # under, and a room that showed two people typing needs the face each one
            # belongs to rather than a bare "somebody is typing".
            await self.send_json({'kind': 'typing', 'by': event['name'], 'id': event['by']})

    async def chat_read(self, event):
        if event['by'] != self.user.pk:
            await self.send_json({'kind': 'read', 'read': event['read']})

    async def chat_reaction(self, event):
        # No "skip the actor" guard here, unlike typing and read: the frame holds
        # the whole mix, so the tab that caused it simply re-reads its own answer,
        # and a second tab of the same person gets told too.
        await self.send_json({'kind': 'reaction', **event['frame']})


def broadcast_message(message):
    """The REST send pushes the row to whoever holds the thread open.

    Held until the send commits, on purpose. The publish is a round trip to Redis, and a
    thread's send already holds a lock on the row it appended: a Redis that slows down
    would slow down every writer in that thread with it, and a send that rolls back after
    the frame went out leaves the other person looking at a message that was never stored.

    The door is the thread's own, so a room of nine is addressed by its row rather than
    by a pair of numbers that cannot name more than two people.
    """
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer
    from django.db import transaction

    # Deferred: views imports this module, so the serializer comes along only
    # at call time to keep the import cycle from closing.
    from .views import MessageSerializer

    payload = MessageSerializer(message).data
    group = room(message.conversation)

    def deliver():
        try:
            async_to_sync(get_channel_layer().group_send)(
                group, {'type': 'chat.message', 'message': payload})
        except Exception:  # noqa: BLE001 - the open socket is a courtesy, the row is stored
            pass

    transaction.on_commit(deliver)


def broadcast_read(reader_id, conversation, count):
    """A receipt that flips via REST still belongs on the open thread's wire."""
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer
    from django.db import transaction

    group = room(conversation)

    def deliver():
        try:
            async_to_sync(get_channel_layer().group_send)(
                group, {'type': 'chat.read', 'by': reader_id, 'read': count})
        except Exception:  # noqa: BLE001 - a receipt nobody got is worth nothing
            pass

    transaction.on_commit(deliver)


def broadcast_typing(conversation, user):
    """One member's keystroke, aimed at everybody else in the room.

    The pair's typing beat lives in the cache because two readers is all a stream
    has to ask. A room's beat goes straight down its own wire instead: nobody
    polls ninety flags once a second to find out that one person is thinking.
    """
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer

    def deliver():
        try:
            async_to_sync(get_channel_layer().group_send)(room(conversation), {
                'type': 'chat.typing', 'by': user.pk, 'name': user.username,
            })
        except Exception:  # noqa: BLE001 - a keystroke nobody saw costs nothing
            pass

    # Nothing is stored and no transaction is held, so the frame goes now: a beat
    # that waited for a commit would land after the person had stopped typing.
    deliver()


def broadcast_reaction(message_id, kinds, by=None, reaction=None):
    """An emoji cast on a row rides the thread's open wire to both readers.

    The whole mix travels rather than the delta: a socket that missed a beat, or
    a client that toggled twice before an answer came back, still lands on the
    true count instead of stacking one.
    """
    from asgiref.sync import async_to_sync
    from channels.layers import get_channel_layer
    from django.db import transaction

    from .models import Message

    row = Message.objects.filter(pk=message_id).select_related('conversation').first()
    if row is None:
        return
    group = room(row.conversation)
    frame = {
        'target': 'message',
        'message': str(message_id),
        'kinds': kinds,
        'by': by,
        'reaction': reaction,
    }

    def deliver():
        try:
            async_to_sync(get_channel_layer().group_send)(
                group, {'type': 'chat.reaction', 'frame': frame})
        except Exception:  # noqa: BLE001 - the row is stored, the wire is a courtesy
            pass

    transaction.on_commit(deliver)
