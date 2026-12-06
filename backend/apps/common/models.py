from django.db import models
from django.utils import timezone


class MediaBlob(models.Model):
    """Uploaded bytes that have to outlive the server they were sent to.

    A hosted filesystem is rebuilt from the image on every deploy, so a photo
    written to /media is gone at the next push. The demo's database is the one
    thing that survives, so small uploads are kept here under the same key the
    URL already names, and /media answers from this row before the disk.
    """

    key = models.CharField(max_length=160, unique=True)
    content_type = models.CharField(max_length=60)
    size = models.PositiveIntegerField()
    data = models.BinaryField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.key} ({self.size} bytes)'


class MailTally(models.Model):
    """Letters posted, one row per provider day.

    The mail provider counts messages and stops answering at a daily ceiling, and no
    other table here sees all of them: the Outbox keeps only the letters a person
    waits on for days, and a one-time code is deliberately not among them. Without
    this row the desk finds out it ran out of email when a signup does.

    The day is UTC because that is the clock the provider's quota resets on, not the
    one a reader in Kathmandu looks at.
    """

    day = models.DateField(unique=True)
    sent = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-day']

    def __str__(self):
        return f'{self.day} ({self.sent} sent)'


class Outbox(models.Model):
    """A letter this deployment promised to post, kept until a provider answers.

    The thread that used to carry a notification to Resend was a daemon: a redeploy
    mid-send killed it, and the notice was gone with no record that it was ever
    meant to exist. That is how a promotion request could reach the desk and never
    reach the inbox. Writing the row first means the promise survives the process
    that made it, and the sender can be a bounded loop that retries instead of a
    burst of threads that races the provider's ten requests a second.

    Only letters a person is waiting on days later belong here. A one-time code
    lives ten minutes, so a copy of it in a table would outlive the reason for it.
    """

    class State(models.TextChoices):
        QUEUED = 'queued', 'Queued'
        SENT = 'sent', 'Sent'
        FAILED = 'failed', 'Failed'

    to = models.CharField(max_length=320)
    subject = models.CharField(max_length=200, blank=True)
    task = models.CharField(max_length=120)
    args = models.JSONField(default=list)
    state = models.CharField(max_length=8, choices=State.choices, default=State.QUEUED, db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    available_at = models.DateTimeField(default=timezone.now, db_index=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    detail = models.CharField(max_length=400, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f'{self.state} {self.to} {self.subject}'.strip()
