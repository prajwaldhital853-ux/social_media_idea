"""The clock that turns a waiting draft into a post.

Nothing on this platform runs on a timer but Celery beat, so the beat schedule calls
`publish_due` every thirty seconds and this module decides what goes out. Thirty
seconds is the whole accuracy budget a member can be promised: the shelf says "around
7:00 pm", not "at 7:00:00 pm", and a post that lands twenty seconds after its chosen
minute is the thing the person asked for.

Two rules shape everything below.

*A scheduled post is only judged once at the door, and twice again when it goes out.*
Scheduling spends the post's share of the spam budget immediately, so a queue cannot be
used to post past the hourly ceiling. Then the seconds before publishing re-read the
account and the switches, because a campaign of promises made three weeks ago is not a
license to publish into an account the console has since locked or a feature the desk has
since closed.

*Waiting is not the same as failing.* A closed video switch or a temporary password lock
holds the row for another pass; a suspended account, a banned sentence or an attachment
that is gone ends it and says so in the bell and in the mailbox. A row that holds too many
times ends as failed rather than retrying at every beat forever.
"""

import logging
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone

from apps.common import features
from apps.common.emails import queue_event_email
from apps.common.rules import desk, whole
from apps.notifications.services import notify

from .models import Post, PostMedia, ScheduledPost

logger = logging.getLogger(__name__)

# The member picked their minute off a Kathmandu calendar, so that is the calendar every
# letter and refusal about it is read back to them in. Django's own clock runs in UTC.
KATHMANDU = ZoneInfo('Asia/Kathmandu')


def wall_clock(at):
    """A promise read back the way the composer wrote it: 10 Dec 2026, 7:45 pm."""
    local = at.astimezone(KATHMANDU)
    return (f'{local:%d %b %Y}, {local.hour % 12 or 12}:{local:%M} '
            f'{"am" if local.hour < 12 else "pm"}')

# How far ahead the platform will take a promise, and how close to now it will keep one.
# The ceiling is the marketplace's own horizon, so a queue cannot be used to park a year
# of posts on somebody's profile; the floor exists because a post scheduled for sixty
# seconds away is a race with a thirty-second clock, and losing it would look like the
# feature not working.
MAX_DAYS = 90
MIN_LEAD_MINUTES = 15

# How many posts one person may have waiting at a time. The composer's copy and the
# app's shelf both print this number, so it lives here rather than in the sentences.
OPEN_CEILING = 3

# Rows one pass is allowed to take. Thirty seconds of beat is a long window at this
# size, and a queue that outgrows the pass simply finishes on the next tick.
PASS_ROWS = 25

# A held row waits this long before it is looked at again, and gives up after this many
# waits. Together they are a day: past that, the person who queued the post wants to be
# told it did not go out rather than have it land tomorrow.
RETRY_MINUTES = 15
MAX_HOLDS = 96

# A row caught mid-publish by a deploy is older than this before it is handed back to the
# queue. The write itself is a handful of inserts, so anything past this is a process that
# died rather than one that is still working.
STALE_MINUTES = 15

OPEN = (ScheduledPost.Status.QUEUED, ScheduledPost.Status.SENDING)


class Hold(Exception):
    """Nothing is wrong with this post; something in front of it has to wait."""


class Refusal(Exception):
    """This post is not going out, and its author has to be told why."""


def clean_media(rows):
    """The attachment list a composer sent, kept down to the fields the post door reads.

    A hand-written request can name anything, and `PostMedia(post, **item)` would happily
    be handed `like_count` or `post_id`. Only these keys survive, and a row with no
    address at all is dropped rather than published as a broken picture.
    """
    if not isinstance(rows, list):
        return []
    out = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = str(row.get('url') or row.get('src') or '').strip()
        if not url.startswith(('http://', 'https://', '/')):
            continue
        kind = 'video' if row.get('kind') == 'video' else 'image'
        out.append({
            'kind': kind,
            'url': url[:500],
            'duration': _number(row.get('duration') if 'duration' in row else row.get('dur')),
            'width': _whole(row.get('width') or row.get('w')),
            'height': _whole(row.get('height') or row.get('h')),
        })
    return out


def _number(raw):
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return round(value, 3) if value >= 0 else None


def _whole(raw):
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def open_count(user):
    return ScheduledPost.objects.filter(author=user, status__in=OPEN).count()


def publish_due(now=None):
    """Publish every waiting post whose time has come. Safe to run as often as you like.

    Returns what moved, so the beat log and the console can see a pass did something.
    """
    now = now or timezone.now()
    reclaimed = _reclaim_stalled(now)
    published, held, failed = [], [], []
    ids = list(
        ScheduledPost.objects.filter(status=ScheduledPost.Status.QUEUED, publish_at__lte=now)
        .order_by('publish_at', 'id').values_list('pk', flat=True)[:PASS_ROWS]
    )
    for pk in ids:
        try:
            row = _claim(pk)
        except Exception:  # noqa: BLE001 - one row that cannot be claimed must not freeze the queue
            logger.exception('Could not claim scheduled post %s', pk)
            continue
        if row is None:
            continue
        post = _settle(row)
        if post is not None:
            published.append(post.pk)
        elif row.status == ScheduledPost.Status.PUBLISHED:
            published.append(row.post_id)
        elif row.status == ScheduledPost.Status.FAILED:
            failed.append(row.pk)
        else:
            held.append(row.pk)
    return {'published': published, 'held': held, 'failed': failed, 'reclaimed': reclaimed}


def publish_now(row):
    """Put one waiting post out this second, for its author's Release button.

    Returns the post, or None when it is already out of the queue. The caller re-reads
    the row for the outcome, because a refusal is an answer the button has to print.
    """
    if row.status not in OPEN:
        return None
    claimed = _claim(row.pk)
    if claimed is None:
        row.refresh_from_db(fields=['status', 'detail'])
        return None
    return _settle(claimed)


def _claim(pk):
    """Take one row for this pass, and nobody else's.

    The lock is taken and dropped in its own transaction so the publish writes below run
    without holding a seat; the status test inside the lock is what makes a second pass —
    a worker restarted by a deploy, a Release pressed twice — find nothing to do.

    Nothing is joined here on purpose. Postgres refuses FOR UPDATE across the nullable side
    of an outer join, and author__profile is exactly that, so a select_related through it
    fails the claim instead of speeding it up.
    """
    with transaction.atomic():
        row = (ScheduledPost.objects.select_for_update()
               .filter(pk=pk, status=ScheduledPost.Status.QUEUED).first())
        if row is None:
            return None
        row.status = ScheduledPost.Status.SENDING
        row.save(update_fields=['status', 'updated_at'])
        return row


def _reclaim_stalled(now):
    """Hand back a row whose publishing process died part way through."""
    return ScheduledPost.objects.filter(
        status=ScheduledPost.Status.SENDING,
        updated_at__lt=now - timedelta(minutes=STALE_MINUTES),
    ).update(status=ScheduledPost.Status.QUEUED, updated_at=now)


def _settle(row):
    """One row's whole journey: judge it, write it, or say why it cannot be written."""
    try:
        with transaction.atomic():
            post = _write(row)
    except Hold as hold:
        _defer(row, str(hold))
        return None
    except Refusal as refuse:
        _fail(row, str(refuse))
        return None
    except Exception:  # noqa: BLE001 - a broken box must not swallow a promise
        logger.exception('Could not publish scheduled post %s', row.pk)
        _defer(row, 'The site had trouble publishing it, so it will try again.')
        return None
    row.status = ScheduledPost.Status.PUBLISHED
    row.post = post
    row.detail = ''
    row.save(update_fields=['status', 'post', 'detail', 'updated_at'])
    _announce_live(row, post)
    return post


def _write(row):
    """The publish-time checks and the insert, in one transaction."""
    user = row.author
    if not user.is_active:
        raise Refusal('That account is closed, so the post could not be published.')
    if user.is_suspended or (user.suspend_reason and user.suspended_until is None):
        raise Refusal('That account is suspended, so the post could not be published.')
    if user.is_locked:
        raise Hold('Your account was locked when the time came, so the post is waiting.')
    if not (row.text or '').strip() and not (row.media or []):
        raise Refusal('There was nothing left in that post to publish.')

    media = clean_media(row.media or [])
    if any(item['kind'] == 'video' for item in media) and features.off('video'):
        raise Hold(features.sentence('video'))

    from apps.adminpanel import limits, policy, spam

    try:
        published = limits.public_config()
    except Exception:  # noqa: BLE001 - an unreadable limits desk is not a reason to lose a post
        published = None
    if published:
        text = row.text or ''
        if len(text) > published['text']['characters']:
            raise Refusal(
                f'A post runs up to {published["text"]["characters"]} characters. Yours is {len(text)}.'
            )
        photos = [item for item in media if item['kind'] != 'video']
        clips = [item for item in media if item['kind'] == 'video']
        if len(photos) > published['photo']['per_post']:
            raise Refusal(f'A post carries {published["photo"]["per_post"]} photos. Yours has {len(photos)}.')
        if len(clips) > published['video']['per_post']:
            raise Refusal(f'A post carries {published["video"]["per_post"]} videos. Yours has {len(clips)}.')
        longest = max((item['duration'] or 0 for item in clips), default=0)
        if longest > published['video']['seconds']:
            raise Refusal(f'A video here runs up to {published["video"]["seconds"]} seconds. Yours runs {round(longest)}.')

    hits = policy.scan(row.text)
    if hits:
        raise Refusal(
            'Your post was stopped by the words the platform blocks: '
            + ', '.join(f'"{word}"' for word in hits[:3]) + '.'
        )
    try:
        blocked = spam.blocked_links()
    except Exception:  # noqa: BLE001 - an unreadable list is not a reason to lose a post
        blocked = []
    said = ' '.join((row.text or '').split()).lower()
    hit = next((term for term in blocked if term and term.lower() in said), None)
    if hit:
        raise Refusal(f'The platform has blocked links to {hit}, so this post did not go out.')

    post = Post.objects.create(
        author=user,
        text=row.text or '',
        audience=row.audience if row.audience in dict(Post.Audience.choices) else Post.Audience.PUBLIC,
        status=Post.Status.LIVE,
        mood=row.mood or '',
        place=row.place or '',
        category=row.category or '',
    )
    for position, item in enumerate(media):
        PostMedia.objects.create(
            post=post, position=position, kind=item['kind'], url=item['url'],
            duration=item['duration'], width=item['width'], height=item['height'],
        )
    return post


def _defer(row, reason):
    """Send a row back to the queue for another look, until waiting stops being useful."""
    now = timezone.now()
    row.holds += 1
    row.detail = reason[:400]
    if row.holds > MAX_HOLDS:
        _fail(row, 'That post waited too long for its turn and was not published. '
                   'Publish it yourself from your scheduled list.')
        return
    row.status = ScheduledPost.Status.QUEUED
    row.publish_at = max(row.publish_at, now) + timedelta(minutes=RETRY_MINUTES)
    row.save(update_fields=['status', 'publish_at', 'holds', 'detail', 'updated_at'])


def _fail(row, reason):
    """End the run, and tell the author in the one place they will look for it."""
    row.status = ScheduledPost.Status.FAILED
    row.detail = reason[:400]
    row.save(update_fields=['status', 'detail', 'updated_at'])
    _announce_failed(row)


def _announce_live(row, post):
    """The bell, the wire and the feed's own news of a post that just went out."""
    try:
        from apps.common import pulse
        video = post.media.filter(kind='video').exists()
        pulse.to_site('post_new', id=str(post.pk), author=post.author.username, video=video)
        pulse.to_staff('post_new', id=str(post.pk), author=post.author.username, video=video)
        pulse.to_user(row.author_id, 'scheduled', id=str(row.pk), status=row.status)
    except Exception:  # noqa: BLE001 - the wire is a courtesy, the post is already live
        logger.exception('Could not put the scheduled post %s on the live wire', row.pk)
    notify(row.author, None, 'system', 'Your scheduled post is live.', 'post', str(post.pk))
    _announce_letter(row, post)


def _announce_letter(row, post):
    """The same promise, kept, in the mailbox.

    A member is away from the site when a queue item fires, which is the whole point of
    scheduling it, so the bell alone is a notice they may read a day later. The letter is
    not gated on the warning-email switch because that switch is about staff warnings; this
    is the answer to an instruction the member gave the platform themselves.
    """
    if not row.author.email:
        return
    said = (row.text or '').strip()[:140] or 'a post with no words'
    queue_event_email(
        row.author.email,
        subject='Your scheduled post is live',
        heading='Your post went out',
        message=(f'You asked Exposing to publish a post on {wall_clock(row.publish_at)} Nepal '
                 f'time. It is live now, on your profile and in your followers\' feeds.'),
        details=[('Scheduled for', f'{wall_clock(row.publish_at)} (Nepal time)'),
                 ('Published at', f'{wall_clock(timezone.now())} (Nepal time)'),
                 ('Said', said)],
        cta_label='See the post',
        cta_path=f'/post/{post.pk}',
        footnote='Your waiting posts are under Scheduled posts in your profile.',
    )


def _announce_failed(row):
    """A promise kept is news nobody needs; a promise broken is."""
    ended = wall_clock(row.publish_at)
    notify(row.author, None, 'system', f'Your scheduled post did not go out. {row.detail}')
    try:
        from apps.common import pulse
        pulse.to_user(row.author_id, 'scheduled', id=str(row.pk), status=row.status)
    except Exception:  # noqa: BLE001 - the letter and the bell carry the news either way
        logger.exception('Could not put the failed scheduled post %s on the live wire', row.pk)
    if not row.author.email:
        return
    queue_event_email(
        row.author.email,
        subject='A scheduled post did not go out',
        heading='Your post was not published',
        message=(f'You asked Exposing to publish a post on {ended} Nepal time, and it could '
                 f'not be done. {row.detail} Nothing was charged beyond the post you already spent.'),
        details=[('Scheduled for', f'{ended} (Nepal time)'), ('Reason', row.detail),
                 ('Said', (row.text or '').strip()[:140] or 'a post with no words')],
        cta_label='Open your scheduled posts',
        cta_path='/scheduled',
        footnote='You can post it yourself now, or queue it again for a later time.',
    )


def ceiling(user=None):
    """How many waiting posts one person may hold, from the spam desk.

    The desk row is optional: a platform that has never been told a number still refuses
    a fourth queue item, because three is what the composer promises on screen.
    """
    values = desk()
    return whole(values, 'spam_scheduled_posts', OPEN_CEILING) or OPEN_CEILING
