from celery import shared_task


@shared_task
def publish_scheduled_posts():
    """Send out every post whose chosen minute has arrived.

    The member's clock, not theirs: a queue that only drained while a tab was open would
    publish a person's 7 pm post whenever they next happened to look, which is not the
    promise the composer makes. Beat owns the timer so the app can be closed.
    """
    from apps.posts.scheduled import publish_due

    return publish_due()
