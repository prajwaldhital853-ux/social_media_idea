from django.conf import settings
from django.db import models


class Post(models.Model):
    class Audience(models.TextChoices):
        PUBLIC = 'public', 'Public'
        FOLLOWERS = 'followers', 'Followers only'

    class Status(models.TextChoices):
        LIVE = 'live', 'Live'
        HIDDEN = 'hidden', 'Hidden by moderation'
        REMOVED = 'removed', 'Removed by moderation'

    class Activity(models.TextChoices):
        PROFILE = 'profile', 'New profile photo'
        COVER = 'cover', 'New cover photo'

    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='posts')
    text = models.TextField(blank=True)
    audience = models.CharField(max_length=10, choices=Audience.choices, default=Audience.PUBLIC)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.LIVE)
    # A profile or cover change is published as a post; this says which, so the
    # feed can label it instead of showing an empty caption.
    activity = models.CharField(max_length=10, choices=Activity.choices, blank=True)
    mood = models.CharField(max_length=80, blank=True)
    place = models.CharField(max_length=120, blank=True)
    category = models.CharField(max_length=80, blank=True)
    like_count = models.PositiveIntegerField(default=0)
    comment_count = models.PositiveIntegerField(default=0)
    # A share is counted where it happens: the client has already handed the link
    # to somebody by the time it tells us, so this is a tally, not a transaction.
    share_count = models.PositiveIntegerField(default=0)
    # A reel is watched, not read, so its reach is counted separately from likes.
    views = models.PositiveIntegerField(default=0)
    edited = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['-created_at'], name='post_newest_first'),
            models.Index(fields=['status', 'audience', '-created_at'], name='post_visible_newest'),
            models.Index(fields=['author', '-created_at'], name='post_author_newest'),
        ]

    def __str__(self):
        return f'{self.author.username}: {self.text[:40]}'


class ScheduledPost(models.Model):
    """A post someone wrote now and asked the platform to publish later.

    It is a separate row rather than a fourth `Post` status on purpose. Every reading
    door on the site asks for `status='live'`, the feed orders by `created_at`, and a
    hundred places count or prefetch what a post carries; a queued draft living inside
    `Post` would have to be excluded from all of them, and one missed filter would put
    tomorrow's words in today's feed. Here nothing can leak: the post row does not
    exist until its own time arrives, and the author's shelf reads this table.

    The attachment list is kept as JSON rather than as `PostMedia` rows because
    `PostMedia` hangs off a post that does not exist yet. What is stored is exactly
    what the composer would have sent to /api/posts/, cleaned to the fields that door
    accepts, so publishing is the same write the member could have made by hand.

    The media URLs outlive the request that produced them: an upload has no sweeper,
    and a file a person picked for a post three weeks away is still at the same
    address when the clock gets there.
    """

    class Status(models.TextChoices):
        QUEUED = 'queued', 'Waiting for its time'
        SENDING = 'sending', 'Publishing'
        PUBLISHED = 'published', 'Published'
        FAILED = 'failed', 'Could not be published'

    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='scheduled_posts')
    text = models.TextField(blank=True)
    audience = models.CharField(max_length=10, choices=Post.Audience.choices, default=Post.Audience.PUBLIC)
    mood = models.CharField(max_length=80, blank=True)
    place = models.CharField(max_length=120, blank=True)
    category = models.CharField(max_length=80, blank=True)
    media = models.JSONField(default=list, blank=True)
    publish_at = models.DateTimeField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED, db_index=True)
    # Why a run stopped: the sentence the member is shown, never a stack trace.
    detail = models.CharField(max_length=400, blank=True)
    # A pass that had to wait (a closed switch, a temporary lock) is retried rather
    # than killed, and this is how many times it waited. The cap is what stops a
    # post that can never publish from being re-tried at every beat forever.
    holds = models.PositiveSmallIntegerField(default=0)
    post = models.OneToOneField(
        Post, on_delete=models.SET_NULL, null=True, blank=True, related_name='scheduled_from',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['publish_at']
        indexes = [
            # The sweep's one query: rows whose time has come, in the order they came.
            models.Index(fields=['status', 'publish_at'], name='scheduled_due'),
            models.Index(fields=['author', 'status', 'publish_at'], name='scheduled_author_open'),
        ]

    def __str__(self):
        return f'{self.author.username} for {self.publish_at:%Y-%m-%d %H:%M} ({self.status})'


class SharedPost(models.Model):
    """One person handing one post to somebody else.

    `Post.share_count` is a tally that only goes up, which is fine for the number
    under a card and useless for a ranking: it cannot say that *this* reader is the
    kind who sends things out, so the reach desk would have to guess. A share is the
    strongest signal on the site short of a follow — a person puts their own name
    behind the link — so the paid queue wants it per pair, not pooled.

    The pair is the sender, the post and the person it was handed to, because sending
    a thing to three people is three acts of name-putting-behind, while sending the
    same thing to the same person twice is one act repeated. `with_user` is empty for
    a link that left for another app, where there is no person on Exposing to name;
    that hand-off is remembered once per post for the same reason.
    """

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='shared_posts')
    post = models.ForeignKey(Post, on_delete=models.CASCADE, related_name='shared_by')
    with_user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True,
        related_name='shared_with_me',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['user', '-created_at'], name='shared_post_user_newest'),
        ]
        constraints = [
            # A second copy of the same hand-off to the same person is a repeat, not
            # news: it adds no row, so it adds no tally and no weight in the queue.
            models.UniqueConstraint(fields=['user', 'post', 'with_user'], name='one_share_record_per_pair'),
            models.UniqueConstraint(
                fields=['user', 'post'], condition=models.Q(with_user__isnull=True),
                name='one_link_share_record_per_user_post',
            ),
        ]

    def __str__(self):
        return f'{self.user.username} shared {self.post_id}'


class PostMedia(models.Model):
    class Kind(models.TextChoices):
        IMAGE = 'image', 'Image'
        VIDEO = 'video', 'Video'

    post = models.ForeignKey(Post, on_delete=models.CASCADE, related_name='media')
    kind = models.CharField(max_length=5, choices=Kind.choices, default=Kind.IMAGE)
    url = models.URLField(blank=True)
    file = models.FileField(upload_to='posts/', blank=True)
    duration = models.FloatField(null=True, blank=True)
    width = models.PositiveIntegerField(null=True, blank=True)
    height = models.PositiveIntegerField(null=True, blank=True)
    position = models.PositiveSmallIntegerField(default=0)
    like_count = models.PositiveIntegerField(default=0)
    # How many words are still up on this picture alone. The button beside a
    # picture wears the number, so it is stored rather than counted every time a
    # page of cards is drawn.
    comment_count = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ['position']

    def __str__(self):
        return f'{self.post_id}#{self.position} {self.kind}'