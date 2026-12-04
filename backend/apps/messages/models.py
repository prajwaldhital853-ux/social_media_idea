from django.conf import settings
from django.db import models


class Conversation(models.Model):
    """A thread. Two people, or one named group with a member holding the door.

    A group rides the same rows as a pair on purpose: a message, its receipts,
    its emoji and its unread tally are already written, and the only things a
    group adds to them are a name, a crowd and one person allowed to move the
    crowd about.
    """

    class Kind(models.TextChoices):
        DIRECT = 'direct', 'Direct'
        GROUP = 'group', 'Group'

    participants = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name='conversations')
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.DIRECT)
    # The name is a group's only title, and it is what its members see at the top of
    # the thread, so it is kept short enough to sit on one line on a phone.
    name = models.CharField(max_length=60, blank=True)
    # The room's own face, chosen by whoever opened it. A room without one is stood for
    # by two of its members' faces, so this is a picture rather than a required one.
    avatar_url = models.URLField(blank=True)
    # One member answers for who joins and who is taken out. A transfer moves this
    # pointer and nothing else, so the thread, its rows and its history never move.
    admin = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name='administered_conversations',
    )
    last_message_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=['-last_message_at'], name='conversation_recent'),
            # The inbox puts rooms and pairs on one page and walks them by their newest
            # word, so the two questions it asks are always asked together.
            models.Index(fields=['kind', '-last_message_at'], name='conversation_kind_recent'),
        ]

    def __str__(self):
        return self.name or f'Conversation {self.pk}'

    @property
    def is_group(self):
        return self.kind == self.Kind.GROUP


class ConversationHide(models.Model):
    """One participant's decision that a thread stops appearing in their inbox.

    The row is theirs alone: the other member keeps the thread, and a message
    that later crosses in either direction puts it back — a delete here is a
    tidy-up, not an erasure of anybody's history."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name='hides')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='conversation_hides')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['conversation', 'user'], name='one_hide_per_participant')]
        indexes = [models.Index(fields=['user'], name='conversation_hide_user')]


class ConversationRead(models.Model):
    """How far one member has read in a group thread.

    A pair needs no row like this: the stamp on the message itself can only mean
    one reader. A crowd needs one mark per head, or the first member who opens
    the thread clears everybody's unread count and the bell goes quiet on messages
    nobody has seen. One row per member per group, moved forward, never undone.
    """

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name='reads')
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='conversation_reads')
    at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=['conversation', 'user'], name='one_read_mark_per_member')]
        indexes = [models.Index(fields=['user'], name='conversation_read_user')]


class Message(models.Model):
    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name='messages')
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='sent_messages')
    text = models.TextField()
    delivered_at = models.DateTimeField(null=True, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    # The two stamps a reader can point at. An edit is marked, never hidden: a
    # sentence that quietly changes under somebody is worse than one that says it did.
    edited_at = models.DateTimeField(null=True, blank=True)
    # A retract keeps the row and empties it, so the thread keeps its shape, the
    # unread tally stays honest and both sides are told the same thing happened.
    deleted_at = models.DateTimeField(null=True, blank=True)
    # One level, never a chain: a reply quotes the row it answers and the chip is
    # drawn from that row, so nothing has to walk a list of parents.
    reply = models.ForeignKey('self', null=True, blank=True, on_delete=models.SET_NULL, related_name='replies')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']
        indexes = [models.Index(fields=['conversation', 'created_at'], name='message_conversation_time')]

    def __str__(self):
        return f'{self.sender.username}: {self.text[:40]}'