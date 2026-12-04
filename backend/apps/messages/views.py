from datetime import timedelta

from django.db import transaction
from django.db.models import Count, F, IntegerField, Q, Window
from django.db.models.functions import RowNumber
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
from apps.notifications.services import notify, notify_latest

from . import groups
from .models import Conversation, ConversationHide, ConversationRead, Message
from .consumer import broadcast_message, broadcast_read, broadcast_typing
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
    sender_name = serializers.SerializerMethodField()
    reply_card = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    reactions = serializers.SerializerMethodField()
    my_reaction = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = [
            'id', 'conversation', 'sender', 'sender_username', 'sender_name', 'text', 'status',
            'read_at', 'created_at', 'edited_at', 'deleted_at', 'reply', 'reply_card',
            'reactions', 'my_reaction',
        ]
        read_only_fields = ['id', 'conversation', 'sender', 'read_at', 'created_at']
        list_serializer_class = MessageListSerializer

    def get_sender_name(self, obj):
        """Who said it, in the name the thread shows.

        A pair needs no line above its bubbles, so nothing drew the name; a room
        of nine does, or nobody can tell whose sentence they are reading. It comes
        from the row's own sender rather than the reader's cache so a message that
        arrives live over the wire carries the same title as the page behind it.
        """
        profile = getattr(obj.sender, 'profile', None)
        return (profile.display_name if profile else '') or obj.sender.username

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

    A group row answers from the same reads. It gets its own door in the payload
    instead of a `user`, because a row named after one of nine members is a lie
    about who the thread is with, and its unread comes from per-member marks
    rather than the stamp on the message, which only ever answers for one reader.
    """
    me = request.user.pk
    rooms = {
        conversation.pk: conversation
        for conversation in Conversation.objects.filter(pk__in=ids).select_related('admin__profile')
    }
    group_ids = [conversation_id for conversation_id in ids if groups.is_group(rooms[conversation_id])]
    direct_ids = [conversation_id for conversation_id in ids if conversation_id not in set(group_ids)]
    # The faces an inbox row shows are the first members in, admin aside: enough to
    # recognise the room, capped so a page of hundred-strong groups costs a page of
    # four rows each rather than a thousand people nobody can see.
    edges = Conversation.participants.through.objects.filter(conversation_id__in=ids).exclude(
        user_id=me,
    ).select_related('user__profile').annotate(
        _seat=Window(
            expression=RowNumber(), partition_by=[F('conversation_id')],
            order_by=F('id').asc(), output_field=IntegerField(),
        ),
    ).filter(_seat__lte=groups.CARD_FACES + 1).order_by('conversation_id', '_seat')
    crowd = {}
    for edge in edges:
        crowd.setdefault(edge.conversation_id, []).append(edge.user)
    others = {conversation_id: people[0] for conversation_id, people in crowd.items()}
    # The whole crowd, this reader included. A room's number has to be the same
    # number its own page says, and a tally that quietly drops the person holding
    # the phone reads as one member short the moment the inbox is re-read.
    sizes = {
        row['conversation_id']: row['total']
        for row in Conversation.participants.through.objects.filter(
            conversation_id__in=group_ids,
        ).values('conversation_id').annotate(total=Count('id'))
    }
    latest = {
        message.conversation_id: message
        for message in Message.objects.filter(conversation_id__in=ids).select_related(
            'sender__profile', 'reply__sender__profile',
        )
        .order_by('conversation_id', '-created_at').distinct('conversation_id')
    }
    unread = {
        row['conversation_id']: row['total']
        for row in Message.objects.filter(conversation_id__in=direct_ids, read_at__isnull=True)
        .exclude(sender_id=me).values('conversation_id').annotate(total=Count('id'))
    }
    unread.update(groups.unread(request.user, group_ids))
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
        conversation = rooms[conversation_id]
        other = others.get(conversation_id)
        message = latest.get(conversation_id)
        card = {
            'conversation': conversation_id,
            'user': person(other) if other and not conversation.is_group else None,
            'group': None,
            'last_message': MessageSerializer(message, context=dict(preview_context)).data if message else None,
            'unread': unread.get(conversation_id, 0) if other else 0,
            'mutual': False,
        }
        if conversation.is_group:
            head = groups.head(conversation, request.user)
            head['members'] = [person(user) for user in crowd.get(conversation_id, [])]
            head['count'] = sizes.get(conversation_id, len(head['members']))
            card['group'] = head
        cards.append(card)
    return cards


def _mark_delivered(conversation, reader):
    """Anything the reader just fetched was proven to have reached their device."""
    return conversation.messages.exclude(sender=reader).filter(delivered_at__isnull=True).update(delivered_at=timezone.now())


def _pair(user, other):
    """The one direct thread two accounts hold between them.

    A room is never the answer here: two people who share a group also share a
    private thread, and a handle asked for one must not be handed the other.
    """
    return Conversation.objects.filter(
        kind=Conversation.Kind.DIRECT, participants=user,
    ).filter(participants=other).first()


def _get_or_create_conversation(user, other):
    existing = _pair(user, other)
    if existing:
        return existing
    lo, hi = sorted((user.pk, other.pk))
    with transaction.atomic():
        from django.db import connection
        with connection.cursor() as cursor:
            cursor.execute('SELECT pg_advisory_xact_lock(%s)', [(lo << 32) | hi])
        existing = _pair(user, other)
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
          .exclude(participants__id__in=blocked_others, kind=Conversation.Kind.DIRECT))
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
        broadcast_message(message)
        # A row that landed this moment has nothing under it, so the maps arrive
        # pre-warmed empty rather than asking the database to agree.
        return Response(
            MessageSerializer(message, context={'_message_kinds': {}, '_message_reactions': {}}).data,
            status=status.HTTP_201_CREATED,
        )
    conversation = _pair(request.user, other)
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
    conversation = _pair(request.user, other)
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
        broadcast_read(request.user.pk, conversation, count)
    return Response({'read': count, 'notifications': notifications})


@api_view(['DELETE'])
@permission_classes([IsAuthenticated])
def delete_conversation(request, username):
    """Take one thread out of MY inbox only. The other participant keeps theirs
    untouched — deleting is not retracting what was said — and a message from
    them later puts the thread back, because an inbox that permanently swallowed
    new mail from someone would be a silent block instead of a delete."""
    other = get_object_or_404(User, username=username)
    conversation = _pair(request.user, other)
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
    broadcast_message(message)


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


# A room is a conversation with a name, a crowd and one member holding the door.
# Everything else it does — the send, the quote, the emoji, the bell — is the pair
# code above asked with a different id, because a thread that stopped being a thread
# the moment it grew would be a second product to test.


def _group(request, pk):
    """One room this account is standing in, or nothing.

    Not a member is the same answer as no such group: a room's id is only ever
    worth its name to the people inside it.
    """
    return Conversation.objects.filter(
        pk=pk, kind=Conversation.Kind.GROUP, participants=request.user,
    ).select_related('admin__profile').first()


def _invited(request, raw):
    """The accounts a create or add call pointed at, cleaned of the ones it cannot be.

    Handles and numbers both arrive, because the picker holds both — the suggested
    list is drawn from a username, a search result from an id. Own account, a gone
    account and a repeat drop out here rather than costing the caller a question.
    """
    if isinstance(raw, (str, int)):
        raw = [raw]
    tokens = [str(item).strip() for item in (raw or []) if str(item).strip()]
    ids = [int(token) for token in tokens if token.isdigit()]
    handles = [token for token in tokens if not token.isdigit()]
    found = {}
    # `is_suspended` is a property, not a column, so the standing ban has to be read
    # off the stamp that drives it — a live suspension is one whose clock has not run.
    now = timezone.now()
    base = User.objects.filter(is_active=True).exclude(
        Q(suspended_until__isnull=False) & Q(suspended_until__gt=now),
    )
    if ids:
        found.update({user.pk: user for user in base.filter(pk__in=ids).select_related('profile')})
    if handles:
        found.update({user.pk: user for user in base.filter(username__in=handles).select_related('profile')})
    by_handle = {user.username: user.pk for user in found.values()}
    picked, seen = [], set()
    for token in tokens:
        pk = int(token) if token.isdigit() else by_handle.get(token)
        if pk is None or pk == request.user.pk or pk in seen:
            continue
        seen.add(pk)
        picked.append(found[pk])
    return picked


def _room(request, conversation, members=None):
    """What a room is called, who runs it, who is in it and what is waiting.

    The face list is the top of the member list, so a card that shows four and
    says nine cannot disagree with the page that shows all nine.
    """
    head = groups.head(conversation, request.user)
    everyone = groups.members(conversation)
    head['members'] = (members if members is not None else everyone)[:groups.CARD_FACES]
    head['count'] = len(everyone)
    # How many of that crowd are at their screen. The room's header says it, and the
    # answer travels with the crowd it is counted from so the two cannot disagree.
    head['online'] = sum(1 for one in everyone if one['online'])
    return head


def _room_face(request, raw):
    """A room's own picture, kept only when it is one this site serves.

    A profile's face arrives the same way: the bytes go to /api/uploads/ first and the
    URL that comes back is what the JSON body carries. An address from anywhere else is
    dropped rather than stored, because a room's face is drawn inside every member's
    page and a foreign one would be fetched by all of them.
    """
    url = str(raw or '').strip()
    if not url or '/media/' not in url or len(url) > 200:
        return ''
    return url


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_create(request):
    """Open a named room with a crowd in it, and tell them they are inside."""
    refused = feature_notice('messages')
    if refused:
        return refused
    name = (request.data.get('name') or '').strip()
    if not name:
        return Response({'detail': 'Group name is required.'}, status=400)
    if len(name) > groups.NAME_LIMIT:
        return Response({'detail': f'A group name is at most {groups.NAME_LIMIT} characters.'}, status=400)
    picked = _invited(request, request.data.get('members'))
    if not picked:
        return Response({'detail': 'Choose at least one person for the group.'}, status=400)
    if len(picked) + 1 > groups.MEMBER_LIMIT:
        return Response({'detail': f'A group holds at most {groups.MEMBER_LIMIT} people.'}, status=400)
    # A block is a closed door between two people, and a room is a place they would
    # both be asked to stand in. The create refuses rather than quietly dropping the
    # name: a crowd that lost somebody without saying so never notices it is short.
    if groups.blocked(request.user, [user.pk for user in picked]):
        return Response({'detail': 'You cannot group with this account.'}, status=403)
    text = (request.data.get('text') or '').strip()
    if text:
        too_long = word_limit_error(text, 'message')
        if too_long:
            return Response({'detail': too_long}, status=400)
        refused = write_gate(request, 'message')
        if refused:
            return refused
    mine = person(request.user)['name']
    face = _room_face(request, request.data.get('avatar_url'))
    with transaction.atomic():
        conversation = Conversation.objects.create(
            kind=Conversation.Kind.GROUP, name=name, admin=request.user, avatar_url=face,
            # The inbox walks this column and a room starts empty. Left null it
            # would sit above every thread forever, since Postgres reads a missing
            # stamp as the newest one, so it opens at the moment it was made.
            last_message_at=timezone.now(),
        )
        conversation.participants.set([request.user, *picked])
        message = None
        if text:
            message = Message.objects.create(conversation=conversation, sender=request.user, text=text)
            Conversation.objects.filter(pk=conversation.pk).update(last_message_at=message.created_at)
    for user in picked:
        notify(user, request.user, 'group_added',
               f'{mine} added you to the group "{name}".', 'group', conversation.pk)
    if message is not None:
        broadcast_message(message)
    return Response({
        'group': _room(request, conversation),
        'card': _inbox_cards(request, [conversation.pk])[0],
        'message': MessageSerializer(message, context={'_message_kinds': {}, '_message_reactions': {}}).data
        if message else None,
    }, status=status.HTTP_201_CREATED)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def group_thread(request, pk):
    """One room's page of words, and the words sent into it."""
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    if request.method == 'POST':
        refused = feature_notice('messages')
        if refused:
            return refused
        text = (request.data.get('text') or '').strip()
        if not text:
            return Response({'detail': 'Message text is required.'}, status=400)
        too_long = word_limit_error(text, 'message')
        if too_long:
            return Response({'detail': too_long}, status=400)
        refused = write_gate(request, 'message')
        if refused:
            return refused
        reply = None
        quoted = request.data.get('reply')
        if quoted is not None and str(quoted).isdigit():
            reply = Message.objects.filter(pk=int(quoted), conversation=conversation).first()
        mine = person(request.user)['name']
        with transaction.atomic():
            message = Message.objects.create(
                conversation=conversation, sender=request.user, text=text, reply=reply,
            )
            Conversation.objects.filter(pk=conversation.pk).update(last_message_at=message.created_at)
            # A word said in the room puts it back in every inbox it was deleted from,
            # not only the writer's — the same rule a pair's message applies. A room
            # that stayed hidden for the nine who did not send it would be a block
            # nobody agreed to.
            ConversationHide.objects.filter(conversation=conversation).delete()
            # A room writes its own reader's mark forward with the row, or the
            # author's badge keeps counting a sentence they are looking at.
            groups.stamp(conversation, request.user, message.created_at)
        # Whoever holds the room open sees the bubble land; the rest are told, one
        # bell row per person per room, and never for themselves.
        for user in conversation.participants.exclude(pk=request.user.pk).select_related('profile'):
            if is_watching(user.pk, conversation.pk, room='g'):
                continue
            notify_latest(user, request.user, 'message',
                          f'{mine} said something in "{conversation.name}".', 'group', conversation.pk)
        broadcast_message(message)
        return Response(
            MessageSerializer(message, context={'_message_kinds': {}, '_message_reactions': {}}).data,
            status=status.HTTP_201_CREATED,
        )
    qs = conversation.messages.select_related('sender__profile', 'reply__sender__profile')
    cursor = decode_cursor(request.query_params.get('cursor'))
    if cursor:
        ts, pk = cursor
        qs = qs.filter(Q(created_at__lt=ts) | Q(created_at=ts, pk__lt=pk))
    rows = list(qs.order_by('-created_at', '-pk')[:41])
    has_more = len(rows) > 40
    rows = rows[:40]
    rows.reverse()
    _mark_delivered(conversation, request.user)
    from apps.common.pagination import encode_cursor
    return Response({
        'conversation': conversation.pk,
        'group': _room(request, conversation),
        'unread': groups.unread(request.user, [conversation.pk]).get(conversation.pk, 0),
        'results': MessageSerializer(rows, many=True, context={'request': request}).data,
        'next_cursor': encode_cursor(rows[0]) if has_more and rows else None,
        'has_more': has_more,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def group_info(request, pk):
    """The room's own page: every face inside, and who holds the door.

    Members is everyone, admin first, and `mine` says whether the reader is that
    person — a normal member reads the same list with the add, remove and transfer
    doors simply missing from the payload rather than hidden by the client.
    """
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    people = groups.members(conversation)
    return Response({
        'group': groups.head(conversation, request.user),
        'members': people,
        'count': conversation.participants.count(),
        'online': sum(1 for one in people if one['online']),
        'unread': groups.unread(request.user, [conversation.pk]).get(conversation.pk, 0),
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def group_presence(request, pk):
    """Who of this room is at their screen, asked on its own.

    The room's header refreshes this while somebody is standing in it, so the answer
    has to cost one indexed read rather than a thread page. A member who has walked
    out is not counted twice: the crowd is read from the same join that lists them.
    """
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    people = groups.members(conversation)
    inside = [one for one in people if one['online']]
    return Response({
        'count': len(people),
        'online': len(inside),
        'members': inside,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def group_reads(request, pk):
    """Who has passed one line of a room, and who has not.

    The tick under a sender's own bubble is the only door here, and the gate is the
    same one the thread already applies: a member of this room, reading a message
    that is in it.
    """
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    raw = str(request.query_params.get('message') or '').strip()
    if not raw.isdigit():
        return Response({'detail': 'No such message.'}, status=400)
    message = conversation.messages.filter(pk=int(raw)).first()
    if message is None:
        return Response({'detail': 'No such message.'}, status=404)
    read, waiting = groups.reads(conversation, message)
    return Response({'read': read, 'not_read': waiting, 'total': conversation.participants.count()})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_add(request, pk):
    """Put more people inside. The door is the admin's alone."""
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    if conversation.admin_id != request.user.pk:
        return Response({'detail': 'Only the admin can add people.'}, status=403)
    inside = set(conversation.participants.values_list('pk', flat=True))
    picked = [user for user in _invited(request, request.data.get('members')) if user.pk not in inside]
    if not picked:
        return Response({'detail': 'Choose someone to add.'}, status=400)
    if len(inside) + len(picked) > groups.MEMBER_LIMIT:
        return Response({'detail': f'A group holds at most {groups.MEMBER_LIMIT} people.'}, status=400)
    if groups.blocked(request.user, [user.pk for user in picked]):
        return Response({'detail': 'You cannot group with this account.'}, status=403)
    conversation.participants.add(*picked)
    # Being put inside a room is the invitation to write there, so it also opens a door
    # the member had once closed on it. A deleted thread is a quiet inbox, not a ban,
    # and one left hidden would answer the very ask this row is here to serve with
    # silence. Same rule the room's own message applies when it crosses.
    ConversationHide.objects.filter(conversation=conversation, user__in=picked).delete()
    mine = person(request.user)['name']
    for user in picked:
        notify(user, request.user, 'group_added',
               f'{mine} added you to the group "{conversation.name}".', 'group', conversation.pk)
    return Response({'group': _room(request, conversation), 'members': groups.members(conversation)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_remove(request, pk):
    """Take one member out. The room, its words and its admin all stay."""
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    if conversation.admin_id != request.user.pk:
        return Response({'detail': 'Only the admin can remove people.'}, status=403)
    target = _invited(request, request.data.get('members'))
    target = [user for user in target if user.pk != request.user.pk]
    if not target:
        return Response({'detail': 'Choose someone to remove.'}, status=400)
    conversation.participants.remove(*target)
    # Their mark and their tidy-up leave with them: a record of how far somebody
    # read a room they are no longer in is nothing anybody can act on, and a hidden
    # thread would silently reappear the day they were invited back.
    ConversationRead.objects.filter(conversation=conversation, user__in=target).delete()
    ConversationHide.objects.filter(conversation=conversation, user__in=target).delete()
    Notification.objects.filter(
        recipient__in=target, kind='group_added', target_type='group', target_id=str(conversation.pk),
    ).delete()
    mine = person(request.user)['name']
    for user in target:
        notify(user, request.user, 'group_removed',
               f'{mine} removed you from the group "{conversation.name}".', 'group', conversation.pk)
    return Response({'group': _room(request, conversation), 'members': groups.members(conversation)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_transfer(request, pk):
    """Hand the door to one member and walk away from it.

    One pointer moves, so nothing else has to: the thread, its rows, its emoji and
    its history stay exactly where they were. The old admin keeps their seat as an
    ordinary member and loses every admin door with this response, because the
    server reads the same column the client does.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    if conversation.admin_id != request.user.pk:
        return Response({'detail': 'Only the admin can hand the group over.'}, status=403)
    picked = _invited(request, request.data.get('member') or request.data.get('members'))
    if len(picked) != 1:
        return Response({'detail': 'Choose one person to hand the group to.'}, status=400)
    successor = picked[0]
    if successor.pk == request.user.pk:
        return Response({'detail': 'You are already the admin.'}, status=400)
    if not conversation.participants.filter(pk=successor.pk).exists():
        return Response({'detail': 'That person is not in the group.'}, status=400)
    conversation.admin = successor
    conversation.save(update_fields=['admin'])
    notify(successor, request.user, 'group_admin',
           f'You are now the admin of the group "{conversation.name}".', 'group', conversation.pk)
    return Response({'group': groups.head(conversation, request.user), 'members': groups.members(conversation)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_leave(request, pk):
    """Walk out of a room. Nobody has to be told twice that the door is open.

    An admin who leaves takes the door with them, so it passes to whoever joined
    first and stays reachable: a room nobody runs can never be added to again, and
    its members would find the management doors shut with nobody left to open them.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    was_admin = conversation.admin_id == request.user.pk
    edges = Conversation.participants.through.objects.filter(
        conversation=conversation,
    ).exclude(user_id=request.user.pk).order_by('id')
    successor = None
    if was_admin:
        for edge in edges:
            successor = edge.user
            break
    conversation.participants.remove(request.user)
    ConversationRead.objects.filter(conversation=conversation, user=request.user).delete()
    if successor is None and not conversation.participants.exists():
        # Nobody is left to read the words, so there is no thread to keep.
        conversation.delete()
        return Response({'detail': 'You left the group.'})
    if successor is not None:
        conversation.admin = successor
        conversation.save(update_fields=['admin'])
        notify(successor, request.user, 'group_admin',
               f'You are now the admin of the group "{conversation.name}".', 'group', conversation.pk)
    return Response({'group': _room(request, conversation), 'members': groups.members(conversation)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_conversation(request, pk):
    """Take a room out of this member's inbox. The room, its words and its crowd stay.

    A delete that destroyed the thread would be a decision nine people never made, so
    this writes the same quiet hide the pair's door does: the row leaves the column and
    the unread tally stops counting it. A sentence sent into the room puts it back for
    everybody, because an inbox that permanently swallowed a room would be a block only
    one member can see.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    ConversationHide.objects.get_or_create(conversation=conversation, user=request.user)
    # The bells of a room this reader just asked not to see are the same noise, and
    # leaving them unread would keep the tab lit over an empty column.
    Notification.objects.filter(
        recipient=request.user, target_type='group', target_id=str(conversation.pk),
        read_at__isnull=True,
    ).update(read_at=timezone.now())
    return Response({'detail': 'Conversation deleted.'})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_delete(request, pk):
    """Close a room for good. The door is the admin's alone, and nothing survives it.

    A leave shuts one person's door and a remove shuts another's; this shuts the room,
    so its words, its marks and its hides go with it by cascade. The members are then
    told from a row that outlives the thread by one number, because a room that simply
    vanishes reads as a bug to everybody but the person who pressed the button.
    """
    refused = feature_notice('messages')
    if refused:
        return refused
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    if conversation.admin_id != request.user.pk:
        return Response({'detail': 'Only the admin can delete the group.'}, status=403)
    name = conversation.name
    room_id = conversation.pk
    mine = person(request.user)['name']
    crowd = list(conversation.participants.exclude(pk=request.user.pk))
    with transaction.atomic():
        conversation.delete()
    # Every bell that named the room goes first: a tray card pointing at a row that no
    # longer exists is a door that only answers "No such group.".
    Notification.objects.filter(
        target_type='group', target_id=str(room_id),
    ).delete()
    for user in crowd:
        notify(user, request.user, 'group_deleted',
               f'{mine} deleted the group "{name}".', 'group', room_id)
    return Response({'deleted': room_id})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_read(request, pk):
    """How far this member has got, and the bells of what they passed."""
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    newest = conversation.messages.order_by('-created_at').values_list('created_at', flat=True).first()
    stamp = groups.stamp(conversation, request.user, newest or timezone.now())
    count = groups.unread(request.user, [conversation.pk]).get(conversation.pk, 0)
    Notification.objects.filter(
        recipient=request.user, target_type='group', target_id=str(conversation.pk),
        read_at__isnull=True,
    ).update(read_at=timezone.now())
    return Response({'read': count, 'at': stamp})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def group_typing(request, pk):
    """A keystroke aimed at a room. Nothing to answer and nothing to keep.

    It rides the live wire instead of the cache the pair typing uses: the cache
    holds one beat per two people, and asking a stream for ninety of them a second
    would cost the room more than it says.
    """
    if feature_notice('messages'):
        return Response({'ok': True})
    conversation = _group(request, pk)
    if conversation is None:
        return Response({'detail': 'No such group.'}, status=404)
    broadcast_typing(conversation, request.user)
    return Response({'ok': True})
