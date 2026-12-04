"""Who is standing at their screen, read off the traffic every client already makes.

Nothing here needs a new call from the browser: every signed-in tab asks for its badges
every thirty seconds and asks again the moment it is woken, and that beat is what keeps
the stamp young. A room asks the question about a handful of people at a time, so the
answer is one indexed read rather than a table of sessions to maintain.
"""

from datetime import timedelta

from django.utils import timezone

from apps.profiles.models import Profile

# Three beats of the badge poll, plus the room to travel. Past this the tab is closed,
# the phone is asleep, or the seat lost the network — none of which is a person who is
# reading, and a room that counted them would promise a reply that never comes.
ALIVE = timedelta(seconds=100)


def beat(user):
    """Mark this account present. One UPDATE, on the row every page already joins."""
    if not user or not user.is_authenticated:
        return
    Profile.objects.filter(user_id=user.pk).update(seen_at=timezone.now())


def online(ids):
    """Which of these accounts are at their screen now."""
    if not ids:
        return set()
    since = timezone.now() - ALIVE
    return set(Profile.objects.filter(user_id__in=ids, seen_at__gte=since).values_list('user_id', flat=True))
