"""End the timed campaigns whose clock has run out.

The feed already reads `ends_at` rather than the status column, so a paid seat is
given up on time by itself. What nothing ever did was write the status: only a
hand moved it, the payer's End button, the desk's stop, a moderation takedown. A
campaign that simply finished therefore stayed "active" on every screen that
reads the column, which is the wallet list, the console's Ended filter and the
counts sitting above it, and the payer was left with an advert that had stopped
running without ever being told it stopped.

Nothing in this deployment runs a scheduler, so this is called from the doors
that are already opened on their own: the cron keep-alive ping, the console's
promotions desk and the payer's own campaign list. That is safe to repeat as
often as those pages load, because a row is closed once under its own lock and
the next call finds nothing left to do.
"""

import logging

from django.db import transaction
from django.utils import timezone

from apps.common.emails import mail_delivery_problem, money_context, queue_event_email
from apps.notifications.services import notify

from .models import Promotion
from .services import campaign_figures

logger = logging.getLogger(__name__)

RUNNING = (Promotion.Status.ACTIVE, Promotion.Status.PAUSED)


def close_expired(now=None):
    """Close every timed run whose end time has passed, and tell its payer.

    Returns the campaigns closed by this call, so a caller can say what moved.
    Nothing refunds: a run that reached its own end time spent the whole window
    it paid for, which is the same rule the desk applies when it stops a
    campaign that still has days left.
    """
    now = now or timezone.now()
    closed = []
    ids = list(Promotion.objects.filter(status__in=RUNNING, ends_at__lt=now).values_list('pk', flat=True))
    for pk in ids:
        with transaction.atomic():
            promo = (Promotion.objects.select_for_update().select_related('owner')
                     .filter(pk=pk).first())
            # A seat may have stopped it, or its payer ended it, in the moment
            # between the list and this lock. That hand already told the owner,
            # so the letter is not posted twice for one campaign.
            if promo is None or promo.status not in RUNNING or not promo.ends_at or promo.ends_at >= now:
                continue
            promo.status = Promotion.Status.ENDED
            promo.save(update_fields=['status'])
            closed.append(promo)
    for promo in closed:
        _announce(promo)
    return closed


def _announce(promo):
    """Say it in the app and in the mailbox, with the numbers the run gathered."""
    figures = campaign_figures([promo]).get(promo.pk) or {}
    reached = figures.get('reach') or 0
    began = promo.starts_at or promo.created_at
    days = max(1, round((promo.ends_at - began).total_seconds() / 86400))
    ended = timezone.localtime(promo.ends_at).strftime('%d %b %Y')

    notify(promo.owner, None, 'promotion',
           f'Your campaign {promo.pk} ended on {ended}. It reached {reached} people.',
           'promotion', promo.pk)
    try:
        from apps.common import pulse
        pulse.to_user(promo.owner_id, 'promotion', id=str(promo.pk), status=promo.status,
                      starts_at=promo.starts_at, ends_at=promo.ends_at)
        pulse.to_staff('promotion', id=str(promo.pk), status=promo.status)
    except Exception:  # noqa: BLE001 - the wire is a courtesy, the campaign is already closed
        logger.exception('Could not put the closed campaign %s on the live wire', promo.pk)

    if not promo.owner.email:
        return
    details = [
        ('Campaign', f'#{promo.pk}'),
        ('Promoting', f'{promo.target_type} #{promo.target_id}'),
        ('Ran for', f'{days} day{"" if days == 1 else "s"}'),
        ('Ended on', ended),
        ('People reached', f'{reached}'),
        ('Impressions', f'{promo.impressions}'),
        ('Taps', f'{promo.clicks}'),
        ('Profile visits', f'{promo.profile_visits}'),
        ('Messages', f'{promo.messages}'),
        ('Coins spent', f'{promo.budget}'),
    ]
    if figures.get('engagement_rate') is not None:
        details.append(('Engagement rate', f'{figures["engagement_rate"]}%'))
    queue_event_email(
        promo.owner.email,
        subject=f'Exposing promotion {promo.pk} ended',
        heading='Your promotion has finished',
        message=(f'Your campaign {promo.pk} ran for {days} day{"" if days == 1 else "s"} and ended on '
                 f'{ended}. It reached {reached} people and spent {promo.budget} coins, which is the whole '
                 'window you paid for, so nothing is owed back.'),
        details=details,
        cta_label='See your numbers',
        cta_path='/wallet/promotions',
        footnote='The post goes back to its normal place in the feed by its own posted date.',
        support=money_context(),
    )
    problem = mail_delivery_problem()
    if problem:
        # A refused provider used to die in the mail thread with no trace at all.
        logger.warning('push: the closing letter for campaign %s was not delivered: %s', promo.pk, problem)
