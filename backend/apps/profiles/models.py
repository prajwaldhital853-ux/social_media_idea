from django.conf import settings
from django.db import models


class Profile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='profile')
    display_name = models.CharField(max_length=120, blank=True)
    bio = models.TextField(blank=True)
    avatar_url = models.URLField(blank=True)
    cover_url = models.URLField(blank=True)
    location = models.CharField(max_length=120, blank=True)
    province = models.CharField(max_length=80, blank=True)
    website = models.URLField(blank=True)
    phone = models.CharField(max_length=40, blank=True)
    links = models.JSONField(default=list, blank=True)
    verified = models.BooleanField(default=False)
    is_private = models.BooleanField(default=False)
    two_step = models.BooleanField(default=True)
    # The in-app bell always records an event; these decide what also lands in
    # the member's inbox — a staff warning on one line, follower and request
    # notices on the other, each switchable without touching the other.
    notify_email = models.BooleanField(default=True)
    notify_follow_email = models.BooleanField(default=True)
    # A letter for every browser this account has never signed in on, right or wrong
    # password. The one notice a member cannot get from the in-app bell, because the
    # person who broke in is reading the bell.
    notify_login_email = models.BooleanField(default=True)
    # Whether a message card quotes what was written or only says somebody wrote.
    # The card is drawn on a lock screen a partner, a parent or a stranger may be
    # reading, so the receiver decides what their own inbox reveals about it.
    notify_message_preview = models.BooleanField(default=True)
    # The last beat this account's screen was open in front of somebody. Every signed-in
    # tab asks for its badges every thirty seconds and again the moment it is woken, so
    # that one already-running call is the heartbeat: a stamp younger than three beats
    # means the reader is there, and an older one means nobody is.
    seen_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.display_name or self.user.username