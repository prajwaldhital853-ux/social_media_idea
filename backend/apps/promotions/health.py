"""Whether paid reach can work at all right now, read from the same dials the feed obeys.

The desk that sells a campaign and the door that places it are two pieces of code, and
every trouble this site has had with reach was one of them moving while the other kept
its old answer: a platform-wide pause nobody noticed, a gap wider than a page of posts,
an audience band no member can answer. None of those raise an error. The feed simply
stops choosing, the advertised post still wears its "Promoted" label in the ordinary
walk, and the one reading that looks correct is the wrong one.

So this runs the same gates `candidates()` and `place()` run, in the same order, from
the same rows, and names the one that stops a card being shown. It is a check and not a
second opinion: nothing here decides what the feed does, and if the two ever disagree
the feed is right and this file is the bug.
"""

from datetime import timedelta
from types import SimpleNamespace

from django.db.models import Count, Q
from django.utils import timezone

from apps.accounts.models import User
from apps.common import features
from apps.common.pagination import KeysetPagination

from .models import Promotion, PromoImpression
# `_shelf` is the same catalog `candidates()` measures a reach promise against. Read
# anywhere else and the check can print a number the feed never sold.
from .services import (AGE_CEIL, AGE_FLOOR, _shelf, age_of, controls, people_reached,
                       target_labels)

PAGE_ROWS = KeysetPagination.page_size
# A campaign nobody has been shown for in a day is either broken or aimed at people who
# are not here. Under a day the site's own quiet hours would report a failure every
# night at three o'clock.
QUIET_DAYS = 1
# How many campaigns one desk load is checked. The newest first, so the numbers a payer
# is asking about today are the ones read first.
CAMPAIGNS = 60
# Below this many members an audience is worth printing even though it does match: a
# campaign sold to three people spends its package in an afternoon.
THIN_AUDIENCE = 10

LEVELS = {'bad': 2, 'warn': 1, 'ok': 0}


def _check(key, level, text, fix=''):
    return {'key': key, 'level': level, 'text': text, 'fix': fix}


def worst(checks):
    """The level a screen should wear for this campaign: the worst thing found."""
    return max((item['level'] for item in checks), key=LEVELS.get, default='ok')


def pool():
    """Every account that could ever be handed a paid card, with the three facts the
    audience filters read.

    A demo profile is not in here: those accounts are refused at every door the site
    has, so a campaign whose audience is only demo profiles has been sold reach nobody
    can meet. A locked account is out for the same reason, and will not be in a feed
    either.
    """
    now = timezone.now()
    rows = User.objects.filter(is_active=True, seeded=False).exclude(
        Q(suspended_until__isnull=False) & Q(suspended_until__gt=now),
    ).values('pk', 'date_of_birth', 'country', 'city')
    people = []
    for row in rows:
        # `age_of` reads one attribute, so the pool row is handed to it in a shell
        # rather than the site's age rule being typed out a second time.
        row['age'] = age_of(SimpleNamespace(date_of_birth=row['date_of_birth']))
        people.append(row)
    return people


def _fits(promo, person):
    """(can this member be reached, did they leave the box blank), mirroring
    `audience_matches` exactly.

    Cities and an age the site was never told exclude. A country nobody typed does
    not: it costs the campaign its audience point and nothing more.
    """
    if person['pk'] == promo.owner_id:
        return True, False
    if promo.cities and str(person['city'] or '').lower() not in {str(c).lower() for c in promo.cities}:
        return False, False
    if promo.age_min > AGE_FLOOR or promo.age_max < AGE_CEIL:
        if person['age'] is None:
            return False, True
        if not promo.age_min <= person['age'] <= promo.age_max:
            return False, False
    if promo.country and person['country']:
        if str(person['country']).lower() != str(promo.country).lower():
            return False, False
    return True, bool(promo.country and not person['country'])


def audience(promo, people):
    """How far this campaign's own filters let it reach among the members who exist."""
    fits = blank = 0
    for person in people:
        ok, unanswered = _fits(promo, person)
        if ok:
            fits += 1
            blank += 1 if unanswered else 0
    return {'people': fits, 'unanswered': blank}


def audience_words(promo):
    """The filters a payer asked for, in the words a seat can act on."""
    parts = []
    if promo.age_min > AGE_FLOOR or promo.age_max < AGE_CEIL:
        parts.append(f'{promo.age_min} to {promo.age_max} years old')
    if promo.country:
        parts.append(f'in {promo.country}')
    if promo.cities:
        parts.append('in ' + ', '.join(str(city) for city in promo.cities))
    return ', '.join(parts) or 'everybody on the site'


def platform(dial=None, live=0):
    """What the whole desk has to get right before any campaign can be shown."""
    dial = dial or controls()
    out = []
    if features.off('promotion'):
        out.append(_check(
            'feature', 'warn',
            f'{features.sentence("promotion")} No new campaign can be bought and nothing can be put '
            'behind one. Campaigns already running are still shown.',
            'Open the door again on the Features desk if closing paying was not the point.'))
    if dial['paused']:
        out.append(_check(
            'paused', 'bad',
            'Paid reach is switched off for the whole platform, so no campaign is being shown to '
            'anybody, whatever its own status says.',
            'Turn the switch back on under The whole platform.'))
    if dial['daily'] <= 0:
        out.append(_check(
            'daily', 'bad',
            'The desk says one person may be handed 0 promotions a day, so the feed chooses nothing.',
            'Set Promotions per person per day above zero.'))
    if dial['gap'] > PAGE_ROWS:
        out.append(_check(
            'gap', 'warn',
            f'The gap is {dial["gap"]} ordinary posts and a feed page is {PAGE_ROWS}, so a paid card '
            'lands at the bottom of a page instead of in the middle of one.',
            'Set the gap to four or fewer to put the cards back inside the walk.'))
    if not live:
        out.append(_check(
            'none', 'ok',
            'No campaign is running, so there is nothing for these dials to place.',
            'A campaign appears here once a seat approves it.'))
    elif not dial['paused'] and dial['daily'] > 0:
        since = timezone.now() - timedelta(days=QUIET_DAYS)
        if not PromoImpression.objects.filter(served_at__gte=since).exists():
            if PromoImpression.objects.exists():
                out.append(_check(
                    'silent', 'bad',
                    f'The platform is meant to be showing paid reach and {live} campaign(s) are '
                    f'running, but no paid card has been written to the ledger in {QUIET_DAYS} day, '
                    'although earlier ones were.',
                    'Read the campaigns below: an audience nobody fits and a gap nobody can wait '
                    'out both look exactly like this.'))
            else:
                out.append(_check(
                    'never', 'warn',
                    'No campaign on this platform has ever been handed to a person, so there is no '
                    f'proof the reach pipeline works yet. {live} campaign(s) are running.',
                    'Open a feed page as a member who fits one of these audiences, then reload '
                    'this desk. A card that was met leaves a ledger row.'))
    return out


def _targets(promos):
    """The advertised rows, read once for the whole desk."""
    posts, listings = {}, {}
    post_ids = [int(p.target_id) for p in promos
                if p.target_type == Promotion.Target.POST and str(p.target_id or '').isdigit()]
    listing_ids = [int(p.target_id) for p in promos
                   if p.target_type == Promotion.Target.LISTING and str(p.target_id or '').isdigit()]
    if post_ids:
        from apps.posts.models import Post
        rows = Post.objects.filter(pk__in=post_ids).select_related('author')
        posts = {row.pk: row for row in rows}
    if listing_ids:
        from apps.marketplace.models import Listing
        listings = {row.pk: row for row in Listing.objects.filter(pk__in=listing_ids)}
    return posts, listings


def _recent_serves(promo_ids):
    """How many separate people each campaign has been handed since the quiet window
    opened. The ledger is the only proof a card was met, so this reads the ledger."""
    since = timezone.now() - timedelta(days=QUIET_DAYS)
    rows = (PromoImpression.objects.filter(promotion_id__in=promo_ids, served_at__gte=since)
            .values('promotion_id').annotate(people=Count('viewer', distinct=True)))
    return {row['promotion_id']: row['people'] for row in rows}


def _is_private(post):
    """Whether the author's own account hides everything they post."""
    profile = getattr(post.author, 'profile', None)
    return bool(profile and profile.is_private)


def campaign_checks(promo, dial, aimed, target, reached, served, promise, members):
    """Every reason this campaign might be taking coins and showing nothing."""
    from apps.marketplace.models import Listing
    from apps.posts.models import Post
    out = []
    now = timezone.now()
    if not str(promo.target_id or '').isdigit():
        return [_check(
            'target', 'bad',
            'The thing this campaign advertises has no readable id, so the feed cannot place it on '
            "anybody's page.", 'End the campaign and let the payer buy it again against a live post.')]
    if not promo.starts_at:
        out.append(_check(
            'unapproved', 'warn',
            'No seat has taken the coins for this run, yet it is marked live and the feed is '
            'placing it, so the platform is giving away reach nobody bought.',
            'Approve it on the campaign page so the payer is billed, or end it.'))
    if promo.ends_at and promo.ends_at <= now:
        out.append(_check(
            'over', 'bad',
            f'Its run ended {timezone.localtime(promo.ends_at).strftime("%d %b %Y")}, so the feed '
            'stopped placing it, but it is still marked active.',
            'End it on the campaign page so the payer reads the same answer.'))
    if target is None:
        out.append(_check(
            'target', 'bad',
            f'The {promo.target_type} it advertises is not on the platform any more, so there is no '
            'card the feed could put in front of anybody.',
            'End the campaign and tell the payer what they bought is gone.'))
    elif promo.target_type == Promotion.Target.POST:
        if target.status != Post.Status.LIVE:
            out.append(_check(
                'hidden', 'bad',
                f'The advertised post is {target.status}, so the feed may not show it to anybody and '
                'no paid card is being placed.', 'Reinstate the post or end the campaign.'))
        elif target.author.is_suspended:
            out.append(_check(
                'suspended', 'bad',
                'The author of the advertised post is locked out of the site, so nothing of theirs is '
                'walked past a reader.', 'End the campaign, or release the account.'))
        elif target.audience != Post.Audience.PUBLIC or _is_private(target):
            out.append(_check(
                'closed', 'warn',
                'The advertised post is only visible to the author or their approved followers, so the '
                'strangers this campaign was sold reach cannot be given to it.',
                'Move the campaign onto a public post, or expect the reach to stop at the followers.'))
    elif target.status != Listing.Status.ACTIVE:
        out.append(_check(
            'hidden', 'bad',
            f'The advertised offer is {target.status}, so the marketplace walk will not carry it.',
            'Reinstate the offer or end the campaign.'))
    if aimed['people'] == 0:
        out.append(_check(
            'audience', 'bad',
            f'Nobody on the site fits the audience this campaign was sold to ({audience_words(promo)}).',
            'Widen the audience on the campaign page, or accept that it will never be shown.'))
    elif aimed['people'] < THIN_AUDIENCE:
        out.append(_check(
            'thin', 'warn',
            f'Only {aimed["people"]} of the {members} members who can sign in fit this audience '
            f'({audience_words(promo)}), so its package will spend quickly or not at all.',
            'Widen the age band, the country or the cities if the payer meant the reach.'))
    if aimed['unanswered']:
        out.append(_check(
            'unanswered', 'warn',
            f'{aimed["unanswered"]} of the members it can reach never told the site their country, so '
            'the campaign is placed for them without scoring the audience point it was sold on.',
            'Nothing to fix here: an empty box is not held against a member.'))
    if promise and reached >= promise:
        out.append(_check(
            'spent', 'warn',
            f'It has been handed to {reached} people, which is the whole reach its package promised, '
            'so the feed stops choosing it while the run is still going.',
            'End the campaign or let the payer buy another run.'))
    # Anything that already explains an empty ledger is not worth saying twice. These
    # are the keys that stop the feed choosing this campaign at all.
    blocked = any(item['key'] in ('target', 'hidden', 'suspended', 'audience', 'over', 'spent')
                  for item in out)
    if served == 0 and not blocked and not dial['paused'] and dial['daily'] > 0:
        out.append(_check(
            'quiet', 'warn',
            f'Nothing has been shown for it in {QUIET_DAYS} day, although {aimed["people"]} members fit '
            'its audience.',
            'Check the dials above, then the post it advertises: a card only appears on a page a '
            'reader actually opens.'))
    return out


def report():
    """The whole reach system, as one answer a desk can print."""
    dial = controls()
    every = Promotion.objects.filter(status=Promotion.Status.ACTIVE)
    total = every.count()
    promos = list(every.select_related('owner')[:CAMPAIGNS])
    ids = [promo.pk for promo in promos]
    people = pool()
    posts, listings = _targets(promos)
    reached = people_reached(ids) if ids else {}
    served = _recent_serves(ids) if ids else {}
    shelf = _shelf()
    labels = target_labels(promos)
    rows = []
    for promo in promos:
        target = (posts if promo.target_type == Promotion.Target.POST else listings).get(
            int(promo.target_id)) if str(promo.target_id or '').isdigit() else None
        aimed = audience(promo, people)
        promise = int((shelf.get(str(promo.package or '')) or {}).get('reach_max') or 0)
        checks = campaign_checks(promo, dial, aimed, target, reached.get(promo.pk, 0),
                                 served.get(promo.pk, 0), promise, len(people))
        rows.append({
            'id': promo.pk,
            'owner': promo.owner.username,
            'target_type': promo.target_type,
            'target_id': str(promo.target_id),
            'label': labels.get((promo.target_type, str(promo.target_id)), ''),
            'status': promo.status,
            'level': worst(checks),
            'audience': aimed['people'],
            'reached': reached.get(promo.pk, 0),
            'promise': promise,
            'served_recent': served.get(promo.pk, 0),
            'ends_at': promo.ends_at,
            'checks': checks,
        })
    lines = platform(dial, live=total)
    if total > len(promos):
        lines.append(_check(
            'capped', 'warn',
            f'{total} campaigns are running and only the newest {CAMPAIGNS} are checked here.',
            'Ask for the older ones by name if one of them is the trouble.'))
    broken = [row for row in rows if row['level'] == 'bad']
    return {
        'ok': not any(item['level'] == 'bad' for item in lines) and not broken,
        'dial': {'paused': dial['paused'], 'daily': dial['daily'], 'repeat': dial['repeat'],
                 'gap': dial['gap'], 'floor': dial['floor'], 'page_rows': PAGE_ROWS},
        'counts': {'live': total, 'checked': len(promos), 'broken': len(broken),
                   'warned': len([row for row in rows if row['level'] == 'warn']),
                   'members': len(people)},
        'platform': lines,
        'campaigns': rows,
    }
