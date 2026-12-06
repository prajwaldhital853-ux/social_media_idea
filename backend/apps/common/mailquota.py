"""How much of the mail provider's day this site has spent, and what is left.

The provider counts messages rather than people, and its free plan stops answering at
a daily ceiling. Nothing else here sees every letter: the Outbox keeps only the ones a
person waits days for, and a one-time code is deliberately not among them. So without
this counter, running out of email is discovered by the next member who cannot sign in.

The day is UTC because that is the clock the quota resets on. `TIME_ZONE` is UTC here
anyway, so the two agree on this deployment.
"""

import logging

from django.db import IntegrityError
from django.db.models import F, Sum
from django.utils import timezone

from .models import MailTally

logger = logging.getLogger(__name__)


def record(count=1, when=None):
    """Stamp one posted letter onto the provider's day.

    It never raises. A counter that breaks a signup in the middle of sending its code
    is worse than a counter that turns out to be short by one.
    """
    day = (when or timezone.now()).date()
    try:
        if not MailTally.objects.filter(day=day).update(sent=F('sent') + count):
            MailTally.objects.get_or_create(day=day, defaults={'sent': count})
    except IntegrityError:
        # Two workers stamped the same first letter of the day. The row exists now.
        MailTally.objects.filter(day=day).update(sent=F('sent') + count)
    except Exception:
        logger.exception('Could not stamp the mail tally')


def usage(now=None):
    """Letters sent today and this month, against the ceilings the desk wrote."""
    from apps.adminpanel import settings_store

    now = now or timezone.now()
    day = now.date()
    first = day.replace(day=1)
    sent_today = MailTally.objects.filter(day=day).values_list('sent', flat=True).first() or 0
    sent_month = MailTally.objects.filter(day__gte=first, day__lte=day).aggregate(
        total=Sum('sent'))['total'] or 0
    limit_day = int(settings_store.get('alert_email_day'))
    limit_month = int(settings_store.get('alert_email_month'))
    return {
        'day': day.isoformat(),
        'sent_today': int(sent_today),
        'sent_month': int(sent_month),
        'limit_day': limit_day,
        'limit_month': limit_month,
        'left_today': max(0, limit_day - int(sent_today)),
        'left_month': max(0, limit_month - int(sent_month)),
        'over_day': int(sent_today) >= limit_day,
        'over_month': int(sent_month) >= limit_month,
    }
