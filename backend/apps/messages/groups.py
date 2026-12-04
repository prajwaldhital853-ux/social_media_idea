"""The group half of a thread: who is inside, who holds the door, where its frames go.

A pair and a crowd write the same rows. What differs is the room the live frames
are addressed to, because the wire next door is named after two people and a group
has more than two, and the mark of who has read what, because one stamp on a row can
only answer for one reader.
"""

from django.db.models import Count, Q
from django.utils import timezone

from apps.common import presence
from apps.common.api import person
from apps.follows.models import Block

from .models import Conversation, ConversationHide, ConversationRead, Message

# A room big enough for a family, a crew or a team, and small enough that the member
# list still reads as a list on a phone. Nothing in this product needs a thousand.
MEMBER_LIMIT = 100
# The name sits alone on the top line of the thread, on one line on a phone.
NAME_LIMIT = 60
# How many faces an inbox row is allowed to show before it counts the rest.
CARD_FACES = 4
# How many rooms one member's unread tally is worth asking about by name. Past this,
# the count walks from the oldest mark instead, which over-reports rather than hides.
UNREAD_ROOMS = 40


def is_group(conversation):
    return conversation is not None and conversation.kind == Conversation.Kind.GROUP


def room(conversation):
    """The channel-layer group this thread's frames are written to.

    A pair keeps its two-number name because every client already holds that socket,
    and a stream that changed its door would have to be reopened by everybody. A group
    is addressed by its row, which is the only name a room of nine has.
    """
    if is_group(conversation):
        return f'chatg.{conversation.pk}'
    pair = sorted(conversation.participants.values_list('id', flat=True))
    if len(pair) < 2:
        return f'chatg.{conversation.pk}'
    return f'chat.{pair[0]}.{pair[1]}'


def members(conversation, limit=None):
    """The people inside, the admin at the head of the list.

    The join order is the through row's own, so a member list reads in the order the
    room was filled rather than by whoever signed up first.

    Each face carries whether they are at their screen. A room is the one place the
    question gets asked, because a room is the one place it is worth answering: who
    is there decides whether anybody will read what was just said.
    """
    edges = Conversation.participants.through.objects.filter(
        conversation=conversation,
    ).select_related('user__profile').order_by('id')
    people = [edge.user for edge in edges]
    admin_id = conversation.admin_id
    ranked = sorted(people, key=lambda user: (user.pk != admin_id,))
    alive = presence.online([user.pk for user in ranked])
    cards = []
    for user in ranked:
        card = person(user)
        card['online'] = user.pk in alive
        cards.append(card)
    return cards[:limit] if limit else cards


def crowd(conversation):
    """Every person inside, in the order the room was filled, admin first."""
    edges = Conversation.participants.through.objects.filter(
        conversation=conversation,
    ).select_related('user__profile').order_by('id')
    people = [edge.user for edge in edges]
    admin_id = conversation.admin_id
    return sorted(people, key=lambda user: (user.pk != admin_id,))


def reads(conversation, message):
    """Who has passed this line, and who has not.

    A member's mark is the newest word they had in front of them, so anybody whose
    mark is at or after this message's own stamp has read it. The reader is never
    listed as somebody who has not: they wrote the line, and a sheet that counted
    them among the absent would be a tally nobody believes.
    """
    marks = {
        row.user_id: row.at
        for row in ConversationRead.objects.filter(conversation=conversation)
    }
    read, waiting = [], []
    for user in crowd(conversation):
        if user.pk == message.sender_id:
            continue
        at = marks.get(user.pk)
        (read if at is not None and at >= message.created_at else waiting).append(user)
    alive = presence.online([user.pk for user in read + waiting])
    def carded(user):
        card = person(user)
        card['online'] = user.pk in alive
        return card
    return [carded(user) for user in read], [carded(user) for user in waiting]


def head(conversation, viewer=None):
    """What a group is called, who runs it, and whether the reader is that person.

    A room keeps its name even after its members walk out, so the caller decides
    whether an empty one is worth drawing.
    """
    admin = getattr(conversation, 'admin', None)
    return {
        'id': conversation.pk,
        'name': conversation.name or 'Group',
        # The room's own face, when whoever opened it gave it one. Every client falls
        # back to two member faces, so an empty string is a pictureless room, not an error.
        'avatar_url': conversation.avatar_url or '',
        'admin': person(admin) if admin else None,
        'mine': bool(admin and viewer is not None and admin.pk == viewer.pk),
    }


def blocked(requester, candidates):
    """Which of these accounts a block stands between, in either direction.

    A block is a closed door between two people, and a group is a room they would both
    be asked to stand in. The add refuses rather than quietly dropping the name: a
    crowd that lost somebody without saying so is a crowd that will never notice.
    """
    if not candidates:
        return []
    pairs = Block.objects.filter(
        Q(blocker=requester) | Q(blocked=requester)
    ).values_list('blocker_id', 'blocked_id')
    shut = {blocked_id if blocker == requester.pk else blocker for blocker, blocked_id in pairs}
    return [pk for pk in candidates if pk in shut]


def unread(user, conversations):
    """How many words each of these rooms holds that this member has not seen.

    One query for the page, in the same spirit as the inbox's four: the mark is per
    room, so the counts are asked with one filter holding each room's own stamp.
    """
    marks = {
        row['conversation_id']: row['at']
        for row in ConversationRead.objects.filter(user=user, conversation_id__in=conversations)
        .values('conversation_id', 'at')
    }
    wanted = [(conversation_id, marks.get(conversation_id)) for conversation_id in conversations]
    query = Q()
    for conversation_id, at in wanted:
        if at is None:
            query |= Q(conversation_id=conversation_id)
        else:
            query |= Q(conversation_id=conversation_id, created_at__gt=at)
    if not query:
        return {}
    rows = (Message.objects.filter(query).exclude(sender=user)
            .values('conversation_id').annotate(total=Count('id')))
    return {row['conversation_id']: row['total'] for row in rows}


def joined(user):
    """Which rooms this member stands in, minus the ones they hid from their inbox.

    The member list, not the read mark, is what answers this. A room somebody was
    added to exists for them from the moment the invite lands, whether or not they
    have ever opened it, and a tally that walked the marks instead would be blind to
    exactly the newcomer the create door made the room for.
    """
    hidden = ConversationHide.objects.filter(user=user).values_list('conversation_id', flat=True)
    return list(
        Conversation.objects.filter(
            kind=Conversation.Kind.GROUP, participants=user,
        ).exclude(pk__in=hidden).values_list('pk', flat=True)
    )


def group_unread(user):
    """Every unread group word this member holds, for the bell on the tab.

    The direct threads answer from the stamp on the message itself. A room has no such
    column, because one reader's answer is not another's, so the count walks the marks.
    A room with no mark yet is read from its first line: being added is the invitation
    to write, and a bell that stayed shut until the member opened the room would hide
    the very message that gives them a reason to.
    A member who walked out, or hid the room from their inbox, has no door left to read
    it through and stops counting — the same rule the badge already applies to threads.
    """
    held = joined(user)
    if not held:
        return 0
    marks = {
        row['conversation_id']: row['at']
        for row in ConversationRead.objects.filter(user=user, conversation_id__in=held)
        .values('conversation_id', 'at')
    }
    query = Q()
    for conversation_id in held[:UNREAD_ROOMS]:
        at = marks.get(conversation_id)
        query |= Q(conversation_id=conversation_id) if at is None else Q(
            conversation_id=conversation_id, created_at__gt=at)
    if len(held) > UNREAD_ROOMS:
        # A member of more rooms than this is counted across all of them with no
        # timestamp at all, which can only over-report: a bell that says two when it is
        # one is honest enough to answer, and a bell that stays shut hides the message.
        query = Q(conversation_id__in=held)
    return Message.objects.filter(query).exclude(sender=user).count()


def stamp(conversation, user, at=None):
    """Move this member's mark in this room forward, and never backward."""
    at = at or timezone.now()
    row = ConversationRead.objects.filter(conversation=conversation, user=user).first()
    if row is None:
        ConversationRead.objects.create(conversation=conversation, user=user, at=at)
        return at
    if row.at < at:
        ConversationRead.objects.filter(pk=row.pk).update(at=at)
        row.at = at
    return row.at
