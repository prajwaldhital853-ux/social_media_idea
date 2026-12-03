from datetime import timedelta

from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.accounts.models import User
from apps.common.api import kind_counts, person, reaction_map
from apps.common.features import notice as feature_notice
from apps.common.pagination import KeysetPagination, decode_cursor
from apps.common.rules import word_limit_error, write_gate
from apps.follows.models import Block, Follow
from apps.notifications.models import Notification
from apps.notifications.services import notify_latest

from .models import Conversation, ConversationHide, Message
from .consumer import broadcast_message, broadcast_read
from .presence import is_watching, note_typing

# How long a sent message stays editable: long enough to fix a typo, short
# enough that nothing a reader already acted on can be quietly rewritten later.
EDIT_WINDOW = timedelta(minutes=20)


def _viewer(context):
    """Whose seat the payload is cut for: a request's, or a stream's own user."""
    request = context.get('request')
    return getattr(request, 'user', None) if request is not None else context.get('user')


class MessageListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        rows = list(data.all() if hasattr(data, 'all') else data)
        ids = [m.pk for m in rows]
        self.context['_message_reactions'] = reaction_map(_viewer(self.context), 'message', ids)
        self.context['_message_kinds'] = kind_counts('message', ids)
        return [self.child.to_representation(row) for row in rows]


class MessageSerializer(serializers.ModelSerializer):
    sender_username = serializers.CharField(source='sender.username', read_only=True)
    reply_card = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    reactions = serializers.SerializerMethodField()
    my_reaction = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = [
            'id', 'conversation', 'sender', 'sender_username', 'text', 'status',
            'read_at', 'created_at', 'edited_at', 'deleted_at', 'reply', 'reply_card',
            'reactions', 'my_reaction',
        ]
        read_only_fields = ['id', 'conversation', 'sender', 'read_at', 'created_at']
        list_serializer_class = MessageListSerializer

    def get_reactions(self, obj):
        # A retracted row shows no emoji: the words people answered are gone, and
        # a heart floating over "this message was deleted" explains nothing.
        if obj.deleted_at is not None:
            return {}
        # A thread page warms this once for every row; a single row reads its own.
        if '_message_kinds' not in self.context:
            self.context['_message_kinds'] = kind_counts('message', [obj.pk])
        return self.context['_message_kinds'].get(str(obj.pk), {})

    def get_my_reaction(self, obj):
        if obj.deleted_at is not None:
            return None
        # A pushed frame is written for no reader in particular, so it answers
        # with nothing: the client keeps the chip the person already tapped.
        if '_message_reactions' not in self.context:
            self.context['_message_reactions'] = reaction_map(_viewer(self.context), 'message', [obj.pk])
        return self.context['_message_reactions'].get(str(obj.pk))

    def get_reply_card(self, obj):
        """The quoted row, drawn small: a name and the first line of what it said.

        The text is read off the row rather than copied into the reply, so a
        message that is later retracted shows as retracted inside the chip too.
        """
        row = obj.reply
        if row is None:
            return None
        profile = getattr(row.sender, 'profile', None)
        return {
            'id': row.pk,
            'sender': row.sender_id,
            'name': (profile.display_name if profile else '') or row.sender.username,
            'text': row.text[:160],
            'deleted': row.deleted_at is not None,
        }

    def get_status(self, obj):
        # One of three receipt states: left my client, reached the recipient's,
        # seen by them. Anything past sent renders as a double tick.
        if obj.read_at:
            return 'read'
        if obj.delivered_at:
            return 'delivered'
        return 'sent'


def _inbox_cards(request, ids):
    """One page of the inbox, in four queries instead of five per row.

    Reading the thread list row by row used to ask for the other person, the last
    message, the unread count and the receipt stamp separately for each of the ten
    conversations — sixty round trips before an inbox appeared.
    """
    me = request.user.pk
    edges = Conversation.participants.through.objects.filter(conversation_id__in=ids).exclude(
        user_id=me,
    ).select_related('user__profile')
    others = {edge.conversation_id: edge.user for edge in edges}
    latest = {
        message.conversation_id: message
        for message in Message.objects.filter(conversation_id__in=ids).select_related(
            'sender__profile', 'reply__sender__profile',
        )
        .order_by('conversation_id', '-created_at').distinct('conversation_id')
    }
    unread = {
        row['conversation_id']: row['total']
        for row in Message.objects.filter(conversation_id__in=ids, read_at__isnull=True)
        .exclude(sender_id=me).values('conversation_id').annotate(total=Count('id'))
    }
    # Fetching a thread proves the message reached this device.
    Message.objects.filter(conversation_id__in=ids, delivered_at__isnull=True).exclude(
        sender_id=me,
    ).update(delivered_at=timezone.now())
    # The preview row carries its emoji too, so an unread heart shows up in the
    # list rather than only once the thread is opened. One pair of grouped reads
    # for the whole page, in the same spirit as the four above.
    previews = [message for message in latest.values() if message is not None]
    preview_context = {
        '_message_kinds': kind_counts('message', [message.pk for message in previews]),
        '_message_reactions': reaction_map(request.user, 'message', [message.pk for message in previews]),
    }
    cards = []
    for conversation_id in ids:
        other = others.get(conversation_id)
        message = latest.get(conversation_id)
        cards.append({
            'conversation': conversation_id,
            'user': person(other) if other else None,
            'last_message': MessageSerializer(message, context=dict(preview_context)).data if message else None,
            'unread': unread.get(conversation_id, 0) if other else 0,
            'mutual': False,
        })
    return cards


def _mark_delivered(conversation, reader):
    """Anything the reader just fetched was proven to have reached their device."""
    return conversation.messages.exclude(sender=reader).filter(delivered_at__isnull=True).update(delivered_at=timezone.now())


def _get_or_create_conversation(user, other):
    existing = Conversation.objects.filter(participants=user).filter(participants=other).first()
    if existing:
        return existing
    lo, hi = sorted((user.pk, other.pk))
    with transaction.atomic():
        from django.db import connection
        with connection.cursor() as cursor:
            cursor.execute('SELECT pg_advisory_xact_lock(%s)', [(lo << 32) | hi])
        existing = Conversation.objects.filter(participants=user).filter(participants=other).first()
        if existing:
            return existing
        conversation = Conversation.objects.create()
        conversation.participants.set([user, other])
    return conversation


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def inbox(request):
    # A thread somebody blocked out of their inbox — either direction of a block,
    # or their own Delete Conversation — is not a row they asked to keep seeing.
    hidden = ConversationHide.objects.filter(user=request.user).values_list('conversation_id', flat=True)
    blocked_others = {
        blocked if blocker == request.user.pk else blocker
        for blocker, blocked in Block.objects.filter(
            Q(blocker=request.user) | Q(blocked=request.user)
        ).values_list('blocker_id', 'blocked_id')
    }
    qs = (Conversation.objects.filter(participants=request.user)
          .exclude(last_message_at__isnull=True)
          .exclude(pk__in=hidden)
          .exclude(participants__id__in=blocked_others))
    # An inbox walks by the last message, not by when the thread was opened:
    # the conversation you typed in a second ago belongs at the top.
    paginator = KeysetPagination('last_message_at')
    rows = paginator.paginate_queryset(qs, request)
    ids = [conversation.pk for conversation in rows]
    response = paginator.get_paginated_response(_inbox_cards(request, ids))
    if not request.query_params.get('cursor'):
        # The band above the threads is everyone this reader follows and has not
        # written to yet — one-way by design: following someone puts them in MY
        # inbox, and they only see the thread once a message actually crosses.
        # Blocks cut both ways, in either direction, and talked threads are
        # already in the list below.
        mine = set(Follow.objects.filter(follower=request.user, status='accepted').values_list('followee_id', flat=True))
        blocked = set(
            Block.objects.filter(Q(blocker=request.user) | Q(blocked=request.user))
            .values_list('blocker_id', 'blocked_id')
        )
        blocked_ids = {(b if a == request.user.pk else a) for a, b in blocked}
        mine_ids = Conversation.participants.through.objects.filter(
            user_id=request.user.pk,
        ).values_list('conversation_id', flat=True)
        talked = set(
            Conversation.participants.through.objects.filter(conversation_id__in=mine_ids)
            .exclude(user_id=request.user.pk).values_list('user_id', flat=True)
        )
        band_users = User.objects.filter(pk__in=mine - talked - blocked_ids).select_related('profile')
        theirs = set(Follow.objects.filter(followee=request.user, status='accepted').values_list('follower_id', flat=True))
        response.data['mutuals'] = [{'user': person(u), 'mutual': u.pk in theirs} for u in band_users]
    return response


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def thread(request, username):
    other = get_object_or_404(User, username=username)
    if other.pk == request.user.pk:
        return Response({'detail': 'You cannot message yourself.'}, status=400)
    if request.method == 'POST':
        # A closed door answers before anything is read or written, so a message that
        # never could have been sent costs no row and no notification. Reading a thread
        # is not blocked: what somebody already wrote you is not un-sent by a switch,
        # and a person who loses their answers has nothing left to come back to.
        refused = feature_notice('messages')
        if refused:
            return refused
        text = (request.data.get('text') or '').strip()
        if not text:
            return Response({'detail': 'Message text is required.'}, status=400)
        too_long = word_limit_error(text, 'message')
        if too_long:
            return Response({'detail': too_long}, status=400)
        if Block.objects.filter(
            Q(blocker=request.user, blocked=other) | Q(blocker=other, blocked=request.user)
        ).exists():
            # A block is a closed door in both directions: an open thread window
            # does not keep it ajar.
            return Response({'detail': 'You cannot message this account.'}, status=403)
        # Nothing is written and no bell is rung past the ceiling the spam desk
        # holds for one account's messages, so a flood costs the sender a minute
        # rather than costing the reader their inbox. It is asked after the block,
        # so a message that could never have been sent spends none of that minute.
        refused = write_gate(request, 'message')
        if refused:
            return refused
        conversation = _get_or_create_conversation(request.user, other)
        reply = None
        quoted = request.data.get('reply')
        if quoted is not None and str(quoted).isdigit():
            # A quote only means something inside this pair's thread. A row that
            # has since been retracted is still worth quoting: the chip says so.
            reply = Message.objects.filter(pk=int(quoted), conversation=conversation).first()
        with transaction.atomic():
            message = Message.objects.create(
                conversation=conversation, sender=request.user, text=text, reply=reply,
            )
            Conversation.objects.filter(pk=conversation.pk).update(last_message_at=message.created_at)
            # A message that crosses puts the thread back into an inbox it was
            # deleted from — for both ends of it.
            ConversationHide.objects.filter(conversation=conversation).delete()
        # A bell for a message the reader is watching happen is a second ping for
        # one event, and the one they did not ask for. Only whoever is away gets
        # told; whoever is here already sees the bubble land.
        if not is_watching(other.pk, request.user.pk):
            notify_latest(other, request.user, 'message', f'{request.user.username} sent you a message.', 'user', request.user.pk)
        # The advert's own number is written here and nowhere else: a tap on
        # "Message now" only opens a window, and the payer is buying the sentence
        # that came out of it. `credited` refuses a campaign this reader was never
        # actually shown, so a chat that was going to happen anyway stays unclaimed.
        from apps.promotions import services as promo_services
        from apps.promotions.models import PromoEvent
        campaign = promo_services.credited(request.user, request.data.get('promo'), other.pk)
        if campaign is not None:
            promo_services.answer(request.user, campaign, PromoEvent.Kind.MESSAGE)
        broadcast_message(message, [request.user.pk, other.pk])
        # A row that landed this moment has nothing under it, so the maps arrive
        # pre-warmed empty rather than asking the database to agree.
        return Response(
            MessageSerializer(message, context={'_message_kinds': {}, '_message_reactions': {}}).data,
            status=status.HTTP_201_CREATED,
        )
    conversation = Conversation.objects.filter(participants=request.user).filter(participants=other).first()
    if not conversation:
        return Response({'results': [], 'next_cursor': None, 'has_more': False, 'conversation': None})
    qs = conversation.messages.select_related('sender__profile', 'reply__sender__profile')
    cursor = decode_cursor(request.query_params.get('cursor'))
    if cursor:
        ts, pk = cursor
        qs = qs.filter(Q(created_at__lt=ts) | Q(created_at=ts, pk__lt=pk))
    # Ten at a time is a page of a feed, not a page of a conversation: a reader
    # going back to last month was tapping for their history one sentence at a
    # time. The rows are short text, so the window is wide instead.
    rows = list(qs.order_by('-created_at', '-pk')[:41])
    has_more = len(rows) > 40
    rows = rows[:40]
    rows.reverse()
    # Fetching the thread proves delivery of everything addressed to the reader,
    # including the older pages this page did not carry.
    _mark_delivered(conversation, request.user)
    from apps.common.pagination import encode_cursor
    return Response({
        'conversation': conversation.pk,
        'results': MessageSerializer(rows, many=True, context={'request': request}).data,
        'next_cursor': encode_cursor(rows[0]) if has_more and rows else None,
        'has_more': has_more,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def mark_read(request, username):
    other = get_object_or_404(User, username=username)
    conversation = Conversation.objects.filter(participants=request.user).filter(participants=other).first()
    if not conversation:
        return Response({'read': 0})
    _mark_delivered(conversation, request.user)
    count = conversation.messages.filter(sender=other, read_at__isnull=True).update(read_at=timezone.now())
    # Reading the thread reads the bells it came from. Without this the same
    # message sits in the tray as "new" after the reader has already answered it
    # — and anyone who arrived from the profile, not the tray, never clears it.
    notifications = Notification.objects.filter(
        recipient=request.user, actor=other, kind='message', read_at__isnull=True,
    ).update(read_at=timezone.now())
    if count:
        broadcast_read(request.user.pk, [request.user.pk, other.pk], count)
    return Response({'read': count, 'notifications': notifications})


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def delete_conversation(request, username):
    """Take one thread out of MY inbox only. The other participant keeps theirs
    untouched — deleting is not retracting what was said — and a message from
    them later puts the thread back, because an inbox that permanently swallowed
    new mail from someone would be a silent block instead of a delete."""
    other = get_object_or_404(User, username=username)
    conversation = Conversation.objects.filter(participants=request.user).filter(participants=other).first()
    if not conversation:
        return Response({'detail': 'Conversation deleted.'})
    ConversationHide.objects.get_or_create(conversation=conversation, user=request.user)
    Notification.objects.filter(
        recipient=request.user, actor=other, kind='message', read_at__isnull=True,
    ).update(read_at=timezone.now())
    return Response({'detail': 'Conversation deleted.'})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def typing(request, username):
    """A keystroke, aimed at one thread. Nothing to answer and nothing to keep.

    The socket carries this for free when it is open; this is the same tell for
    every client whose handshake never made it through the proxy in front of the
    app, and it is deliberately cheap: one cache write, no row, no fan-out.
    """
    other = get_object_or_404(User, username=username)
    if feature_notice('messages'):
        # Nothing to answer and nothing to keep, so the answer is only ever "stop".
        return Response({'ok': True})
    if other.pk != request.user.pk:
        note_typing(request.user.pk, other.pk)
    return Response({'ok': True})


def _own_row(request, pk):
    """One of my own messages, or nothing. Nobody else's row is answerable here."""
    return Message.objects.select_related('conversation').filter(pk=pk, sender=request.user).first()


def _announce(message):
    """Ring this thread on both live wires so the change lands without a reload."""
    broadcast_message(message, list(message.conversation.participants.values_list('id', flat=True)))


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def edit_message(request, pk):
    """Reword a message I sent while the window is open, and mark that I did.

    The window is the design, not a courtesy: a bubble that can change a day later
    is a sentence the reader never agreed to. An old row is refused and the client
    stops offering the door at all.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    message = _own_row(request, pk)
    if message is None or message.deleted_at is not None:
        return Response({'detail': 'No such message.'}, status=404)
    if timezone.now() - message.created_at > EDIT_WINDOW:
        return Response({'detail': 'That message is too old to edit.'}, status=400)
    text = (request.data.get('text') or '').strip()
    if not text:
        return Response({'detail': 'Message text is required.'}, status=400)
    too_long = word_limit_error(text, 'message')
    if too_long:
        return Response({'detail': too_long}, status=400)
    message.text = text
    message.edited_at = timezone.now()
    message.save(update_fields=['text', 'edited_at'])
    _announce(message)
    return Response(MessageSerializer(message, context={'request': request}).data)


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def delete_message(request, pk):
    """Take a message of mine out of both copies of the thread.

    The row stays and its words go. An erased row would leave the other person
    staring at a gap they cannot explain, and the unread tally would disagree with
    the screen; a tombstone tells both of them the same thing that happened.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    message = _own_row(request, pk)
    if message is None or message.deleted_at is not None:
        return Response({'detail': 'No such message.'}, status=404)
    message.text = ''
    message.deleted_at = timezone.now()
    message.save(update_fields=['text', 'deleted_at'])
    _announce(message)
    # The tombstone carries no emoji mix, warmed or otherwise: a retracted row
    # reads as empty whatever the reaction table still holds.
    return Response(MessageSerializer(message, context={'_message_kinds': {}, '_message_reactions': {}}).data)
