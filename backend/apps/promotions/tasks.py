from celery import shared_task

from django.utils import timezone


@shared_task
def close_expired_campaigns():
    """Close every paid campaign whose clock has run out and tell its payer.

    Lived inside /api/ping/ until every healthcheck and keep-alive poll paid a
    Postgres socket for it and filled the server's hundred seats. Beat owns the
    clock now, so the pollers get their yes without touching the database.
    """
    from apps.promotions.closing import close_expired

    closed = close_expired()
    return {'closed': [promo.pk for promo in closed], 'at': timezone.now().isoformat()}
