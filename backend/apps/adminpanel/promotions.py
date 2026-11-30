"""Contract 6.8: the campaigns the platform has to sign off on, and the dials that
decide who is shown them.

Three powers, kept apart because they cost different things. Reading the queue is
one. Approving, refusing, pausing, stopping and refunding is another, and it moves
real coins back through `wallet.apply()`, the same door every other credit uses ,
never a hand-written balance. The third is the reach itself: what a package promises,
how a campaign is ranked into a feed, how often one payer may appear, and a switch
that stops the platform selling reach without ending anybody's campaign.

The site asks for the money when a campaign is approved, not when it is ordered, so
`pending` is a real queue: coins still in the payer's wallet, no run started, nothing
in the feed. Approving is what takes the coins and starts the clock, so `starts_at` is
the line between "charged" and "only promised", every refund below is measured
against it, and a campaign that never started cannot owe money back. A campaign
already running with no review row is *waiting* for a seat to look at it, which is
what the rows this desk inherited from the old rule are.

Nothing here reaches into the member site's tables beyond what its own API does: a
status, an end date, and one append-only ledger row when money returns.
"""

import json
from datetime import timedelta
from decimal import Decimal

from django.db import transaction as db_atomic
from django.utils import timezone

from apps.common.config import PACKAGE_CATALOG
from apps.common.emails import mail_delivery_problem, money_context, queue_event_email
from apps.marketplace.models import Listing
from apps.notifications.services import notify
from apps.posts.models import Post
from apps.promotions.models import Promotion
from apps.promotions.services import campaign_figures
from apps.wallet.models import Transaction, Wallet, apply as coin_apply, locked_coins

from . import review, settings_store
from .journal import record
from .models import PromoReview

# The ranking the feed reads. Shipped as the numbers the code used to hard-code, so
# opening this desk changes nothing on the site until somebody turns a dial.
WEIGHTS = ('algo_weight_like', 'algo_weight_comment', 'algo_weight_save', 'algo_weight_share',
           'algo_weight_watch', 'algo_weight_follow')
ALGO_KEYS = WEIGHTS + ('promo_weight_target', 'algo_relevance_floor', 'promo_daily_cap',
                       'promo_repeat_limit', 'promo_organic_gap')
SWITCH = 'promo_global_pause'
PACKAGES = 'promo_packages'
TURNTABLES = ALGO_KEYS + (SWITCH,)

ACTION_LABELS = {
    PromoReview.Action.APPROVE: 'Approved',
    PromoReview.Action.REJECT: 'Rejected',
    PromoReview.Action.PAUSE: 'Paused',
    PromoReview.Action.RESUME: 'Resumed',
    PromoReview.Action.STOP: 'Stopped',
}
CHOICE_LABELS = {
    PromoReview.Choice.CREDIT: 'refunded',
    PromoReview.Choice.WITHHOLD: 'withheld',
}
DELIVERY = {
    Promotion.Status.DRAFT: 'a draft nobody has run',
    Promotion.Status.PENDING: 'waiting for a seat to approve it',
    Promotion.Status.ACTIVE: 'running in the feed',
    Promotion.Status.PAUSED: 'paused by somebody',
    Promotion.Status.ENDED: 'ended',
    Promotion.Status.REJECTED: 'refused before it ran',
}
TARGET_MODEL = {'post': Post, 'listing': Listing}
_ACTION = {
    'approve': PromoReview.Action.APPROVE,
    'reject': PromoReview.Action.REJECT,
    'pause': PromoReview.Action.PAUSE,
    'resume': PromoReview.Action.RESUME,
    'stop': PromoReview.Action.STOP,
}
_TO = {
    'approve': Promotion.Status.ACTIVE,
    'resume': Promotion.Status.ACTIVE,
    'pause': Promotion.Status.PAUSED,
    'reject': Promotion.Status.REJECTED,
    'stop': Promotion.Status.ENDED,
}
# A campaign that has a start date was paid for; one that does not is only a promise
# the desk has not taken money against yet.
CLOSING = (Promotion.Status.ENDED, Promotion.Status.REJECTED)


def _number(value):
    try:
        return max(0, int(float(value)))
    except (TypeError, ValueError):
        return 0


def _digits(text):
    """`Up to 3,000 people` → 3000, so a sentence the site shipped with becomes a number."""
    keep = ''.join(char for char in str(text or '') if char.isdigit())
    return int(keep) if keep else 0


def _shape(pack):
    """One package in the shape this desk edits: a price, a run, a reach promise."""
    reach_max = pack.get('reach_max') if isinstance(pack, dict) else None
    reach_max = _digits(pack.get('reach')) if reach_max in (None, '') else _number(reach_max)
    out = {
        'id': str(pack.get('id') or '').strip()[:24],
        'name': str(pack.get('name') or '').strip()[:40],
        'coins': _number(pack.get('coins')),
        'days': _number(pack.get('days')),
        'reach_max': reach_max,
    }
    out['reach'] = f'Up to {out["reach_max"]:,} people' if out['reach_max'] else 'no reach promised'
    return out


def shipped():
    return [_shape(pack) for pack in PACKAGE_CATALOG]


def packages():
    """The catalog a campaign is bought from, as this desk has it right now."""
    raw = str(settings_store.get(PACKAGES) or '').strip()
    if not raw:
        return shipped()
    try:
        rows = json.loads(raw)
    except ValueError:
        # A row that stopped being JSON must not take the storefront down: fall back
        # to the shipped catalog and let the desk say which one it is showing.
        return shipped()
    if not isinstance(rows, list) or not rows:
        return shipped()
    return [_shape(item) for item in rows if isinstance(item, dict)]


def is_edited():
    return bool(str(settings_store.get(PACKAGES) or '').strip())


def package_by_id(package_id):
    for pack in packages():
        if pack['id'] == str(package_id or ''):
            return pack
    return None


def write_packages(actor, rows):
    """Replace the catalog. Returns (status, body)."""
    if not isinstance(rows, list):
        bad = ['The catalog is a list of packages.']
        return 400, {'errors': bad, 'detail': ' '.join(bad)}
    clean, bad = [], []
    for item in rows:
        pack = _shape(item if isinstance(item, dict) else {})
        if not pack['name']:
            bad.append('Every package needs a name a payer can choose.')
        elif pack['coins'] <= 0:
            bad.append(f'{pack["name"]}: a Coin price above zero, or it is not a price.')
        elif pack['days'] <= 0:
            bad.append(f'{pack["name"]}: how many days it runs has to be above zero.')
        elif any(other['id'] == pack['id'] for other in clean):
            bad.append(f'{pack["name"]}: two packages cannot share one id.')
        else:
            clean.append(pack)
    if not clean and not bad:
        bad.append('Keep at least one package, or nobody can buy reach at all.')
    if bad:
        return 400, {'errors': bad, 'detail': ' '.join(bad)}
    settings_store.write(actor, {PACKAGES: json.dumps(clean)})
    record(actor, 'promo_packages', 'promotion packages',
           'Rewrote the packages: ' + ', '.join(
               f'{pack["name"]} ({pack["coins"]} coins / {pack["days"]} d / {pack["reach"]})'
               for pack in clean) + '.')
    return 200, {
        'packages': clean,
        'detail': 'The catalog is live. A campaign already bought keeps the price it paid; these are '
                  'the numbers the next payer is quoted.',
    }


def latest(promotion_pk):
    return PromoReview.objects.filter(promotion_id=promotion_pk).order_by('-created_at', '-id').first()


def _review_row(item):
    return {
        'action': item.action,
        'label': ACTION_LABELS.get(item.action, item.action),
        'reason': item.reason,
        'coins_refunded': str(item.coins_refunded),
        'choice': CHOICE_LABELS.get(item.choice) or None,
        'by': item.actor.username if item.actor else None,
        'at': item.created_at.isoformat(),
    }


def reviews(promotion_pk):
    """Every decision on one campaign, oldest first, the paper a dispute is settled from."""
    return [_review_row(item) for item in
            PromoReview.objects.filter(promotion_id=promotion_pk).order_by('created_at', 'id')]


def sign_off(promo, last=None):
    """What a seat last said about this campaign, or that nobody has said anything."""
    last = last if last is not None else latest(promo.pk)
    if last is None:
        waiting = promo.status in (Promotion.Status.PENDING, Promotion.Status.ACTIVE)
        return 'waiting' if waiting else 'none'
    return last.action


def target_of(promo):
    """The post or listing the money is spent on, or None if it no longer exists."""
    pk = review.pk_of(promo.target_id)
    model = TARGET_MODEL.get(promo.target_type)
    if pk is None or model is None:
        return None
    who = 'author' if promo.target_type == 'post' else 'seller'
    return model.objects.filter(pk=pk).select_related(who).first()


def owed(promo, action, now=None):
    """The coins this decision would hand back, before anybody clicks it.

    Nothing is owed on a campaign that was never charged, `starts_at` is empty on
    one still waiting for approval, and paying it out would hand the payer coins
    they never gave up. A refused campaign that did run gives back what it never
    spent, pro-rated against its end date. A stopped one gives back only the part
    of its run it never got, and an open-ended campaign has no unrun part, so a
    stop there owes nothing and says so instead of inventing a number.
    """
    now = now or timezone.now()
    budget = Decimal(str(promo.budget or 0))
    if budget <= 0 or promo.starts_at is None:
        return Decimal('0')
    if action == 'reject':
        return review.unspent(promo, now) if promo.ends_at else budget
    if action == 'stop':
        return review.unspent(promo, now)
    return Decimal('0')


def row(promo, last=None, deep=False, figures=None):
    """One campaign as the desk sees it: who paid, what they bought, what is on it.

    `figures` is what `campaign_figures` answers for a whole page at once. A caller
    that has the page passes it, because the ranking inside those figures reads every
    campaign on the platform and running it per row would make a queue of forty rows
    do that scan forty times.
    """
    last = last if last is not None else latest(promo.pk)
    now = timezone.now()
    state = sign_off(promo, last)
    target = target_of(promo)
    pack = package_by_id(promo.package)
    tuned = figures or campaign_figures([promo])[promo.pk]
    out = {
        'id': promo.pk,
        'owner': promo.owner.username,
        'card': review.preview(promo.target_type, target) if deep else None,
        'target': {'type': promo.target_type, 'id': promo.target_id,
                   'state': review.state_of(promo.target_type, target) if target is not None else 'gone',
                   'text': (target.text if promo.target_type == 'post' else target.title)[:220]
                   if target is not None else ''},
        'status': promo.status,
        'status_label': promo.get_status_display(),
        'running': promo.status == Promotion.Status.ACTIVE,
        'sign_off': state,
        'sign_off_label': ACTION_LABELS.get(state) or ('Waiting on a seat' if state == 'waiting' else 'Nobody yet'),
        'delivery': DELIVERY.get(promo.status, promo.status),
        'category': promo.category,
        'targeting': {'age_min': promo.age_min, 'age_max': promo.age_max,
                      'country': promo.country, 'cities': list(promo.cities or [])},
        'package': pack or (None if not promo.package and not promo.budget else {
            'id': promo.package, 'name': promo.package or 'bought as a budget',
            'coins': _number(promo.budget), 'days': None, 'reach': 'no package on the row',
            'reach_max': 0,
        }),
        'coins': str(promo.budget),
        # False until a seat approves the order: the coins are still in the payer's
        # wallet and the run clock has not started.
        'charged': promo.starts_at is not None,
        'impressions': promo.impressions,
        'clicks': promo.clicks,
        'profile_visits': promo.profile_visits,
        # The reader who went as far as writing to the payer. Counted at the chat's
        # own door, from the campaign the advert actually carried them out of.
        'messages': promo.messages,
        # The last time the payer moved the audience themselves — the answer to "why
        # did this run's numbers turn around on the ninth?".
        'edited_at': promo.edited_at.isoformat() if promo.edited_at else None,
        'reach': tuned['reach'],
        'cpm': tuned['cpm'],
        'cpr': tuned['cpr'],
        'conversion_rate': tuned['conversion_rate'],
        'engagement_rate': tuned['engagement_rate'],
        'quality': tuned['quality'],
        # What the package promised against what the ledger has actually handed out.
        # A payer reading "up to 40,000 people" beside a campaign that reached 300 is
        # a conversation the desk should be able to have without opening a console.
        'reach_bought': (pack or {}).get('reach_max') or 0,
        'delivered': promo.impressions,
        'people': tuned['reach'] if deep else None,
        'created_at': promo.created_at.isoformat(),
        'starts_at': promo.starts_at.isoformat() if promo.starts_at else None,
        'ends_at': promo.ends_at.isoformat() if promo.ends_at else None,
        'age_hours': round((now - promo.created_at).total_seconds() / 3600, 1),
        'left_hours': round((promo.ends_at - now).total_seconds() / 3600, 1) if promo.ends_at else None,
        'refund_reject': str(owed(promo, 'reject', now)),
        'refund_stop': str(owed(promo, 'stop', now)),
        'pile': review.pile(promo.target_type, promo.target_id),
        'today': Promotion.objects.filter(owner=promo.owner, created_at__date=now.date()).count(),
    }
    if last is not None:
        out['review'] = _review_row(last)
        out['took'] = str(last.created_at - promo.created_at).split('.')[0]
    return out


def _coins(value):
    """`800.00` → `800`. Coins are counted in whole numbers by everybody who reads
    these sentences, so a balance shown with pennies on it looks like a bug."""
    number = Decimal(str(value or 0))
    if number == number.to_integral_value():
        return str(number.quantize(Decimal(1)))
    return str(number.normalize())


def _said(action, promo, refund, taken=Decimal('0')):
    if action == 'approve':
        if taken > 0:
            return (f'Campaign {promo.pk} approved. {_coins(taken)} coins left @{promo.owner.username}‘s '
                    'wallet and the run clock started today.')
        return (f'Campaign {promo.pk} approved and running. The coins were taken when it was first '
                'approved, so nothing was charged again.')
    if action == 'reject':
        if refund:
            return (f'Campaign {promo.pk} refused. {_coins(refund)} coins of the part it never ran '
                    'went back through the ledger.')
        return (f'Campaign {promo.pk} refused before it ran. Nothing was charged, so the payer’s balance '
                'never moved.')
    if action == 'pause':
        return f'Campaign {promo.pk} is out of the feed until it is resumed. The coins it paid stay spent.'
    if action == 'resume':
        return f'Campaign {promo.pk} is running again, on the end date it already had.'
    return (f'Campaign {promo.pk} stopped. {_coins(refund)} coins of the unrun part went back.'
            if refund else f'Campaign {promo.pk} stopped and nothing was refunded, the reason is on the row.')


def decide(promo, actor, action, reason='', choice=''):
    """Approve, refuse, pause, resume or stop one campaign. Returns (status, body).

    Approving an order is the moment the money moves: the coins leave the payer's wallet,
    `starts_at` is stamped, and the package's days begin to count from today. A refusal
    before that moment costs the payer nothing and pays nothing back, they never gave
    the coins up. A refusal or a stop after it is measured against what the campaign
    never got, and the seat has to choose out loud whether a stop refunds or keeps that
    part, because the run was approved and paid for.
    """
    reason = str(reason or '').strip()[:240]
    choice = str(choice or '').strip()
    if action not in _ACTION:
        return 400, {'detail': 'Approve, reject, pause, resume or stop.'}
    if action in ('reject', 'stop') and not reason:
        return 400, {'detail': 'Say why the campaign is refused, the payer is told this sentence.'
                              if action == 'reject' else
                              'Say why this paid run is ending early. The sentence goes on the record.'}
    if action == 'stop' and choice not in ('credit', 'withhold'):
        return 400, {'detail': 'Choose whether the unrun part of the budget is refunded or withheld.'}

    with db_atomic.atomic():
        # Every gate below reads the row while it is locked, so two seats deciding the
        # same campaign at the same moment meet at the first verdict and the coins
        # move exactly once.
        promo = Promotion.objects.select_for_update().select_related('owner').get(pk=promo.pk)
        if promo.status in CLOSING:
            return 409, {'detail': 'That campaign is closed. Nothing here changes it again.'}
        if action in ('approve', 'resume') and promo.ends_at and promo.ends_at <= timezone.now():
            return 409, {'detail': 'Its run is over. Approving it now would promise reach that no longer exists.'}
        if action == 'approve' and promo.status == Promotion.Status.DRAFT:
            return 400, {'detail': 'A draft has not been ordered yet, there is nothing here to approve.'}
        if action == 'approve' and target_of(promo) is None:
            # An order can sit in the queue long enough for the post or listing it points
            # at to be deleted or taken down. Charging the payer then would buy reach on
            # nothing, so the desk has to refuse it instead.
            return 409, {'detail': 'The content this campaign points at is gone, so there is nothing here to give '
                                   'reach to. Refuse the order, no coins were taken from the payer.'}
        if action == 'pause' and promo.status != Promotion.Status.ACTIVE:
            return 400, {'detail': 'Only a campaign that is running can be paused.'}
        if action == 'resume' and promo.status != Promotion.Status.PAUSED:
            return 400, {'detail': 'That campaign is not paused.'}

        now = timezone.now()
        budget = Decimal(str(promo.budget or 0))
        pack = package_by_id(promo.package)
        # Only an order still sitting in the queue is bought here. A campaign that already
        # has a start date was paid for on the day it was first approved, and a running row
        # that predates this rule is left as it was found.
        ordering = action == 'approve' and promo.starts_at is None and promo.status == Promotion.Status.PENDING
        held = action == 'stop' and choice == 'withhold'
        refund = Decimal('0') if held or action not in ('reject', 'stop') else owed(promo, action, now)
        status = _TO[action]
        taken = Decimal('0')
        starts_at, ends_at = promo.starts_at, promo.ends_at
        if ordering:
            taken = budget
            starts_at = now
            days = (pack or {}).get('days') or 0
            if days:
                ends_at = now + timedelta(days=days)
            if taken > 0:
                wallet, _ = Wallet.objects.get_or_create(user=promo.owner)
                # The payer may have spent the balance down while the order waited. Taking
                # the coins then would push them into the negative, so the desk is told to
                # refuse the campaign instead of the ledger raising the alarm later.
                if wallet.balance < taken:
                    return 409, {
                        'detail': f'@{promo.owner.username} now has {_coins(wallet.balance)} coins and this '
                                  f'campaign costs {_coins(taken)}. Refuse it, or wait until they buy coins.'}
                # Coins locked under a refund the coin desk has not paid are money already
                # promised, so they cannot also buy a campaign on top of the promise.
                promise = locked_coins(wallet.pk)
                if wallet.balance - promise < taken:
                    return 409, {
                        'detail': f'{_coins(promise)} of @{promo.owner.username}\'s {_coins(wallet.balance)} coins '
                                  f'are locked for a refund that has not been paid yet. Settle that refund first, '
                                  f'or refuse this campaign.'}

        Promotion.objects.filter(pk=promo.pk).update(
            status=status, starts_at=starts_at,
            ends_at=now if status == Promotion.Status.ENDED else ends_at)
        promo.refresh_from_db()
        if taken > 0:
            wallet, _ = Wallet.objects.get_or_create(user=promo.owner)
            coin_apply(wallet.pk, Transaction.Kind.DEBIT, taken,
                       f'Promotion {promo.pk}, {pack["name"] if pack else "custom budget"}'
                       f'{f" ({pack["days"]} days)" if pack and pack.get("days") else ""}, '
                       f'approved by {actor.username}',
                       actor=actor, ref=f'promotion:{promo.pk}')
        if refund > 0:
            wallet, _ = Wallet.objects.get_or_create(user=promo.owner)
            coin_apply(wallet.pk, Transaction.Kind.CREDIT, refund,
                       f'Refund: campaign {promo.pk} {action} by {actor.username}',
                       actor=actor, ref=f'promotion:{promo.pk}')
        entry = PromoReview.objects.create(
            promotion=promo, actor=actor, action=_ACTION[action], reason=reason, coins_refunded=refund,
            choice=PromoReview.Choice.CREDIT if refund > 0
            else (PromoReview.Choice.WITHHOLD if held else ''),
        )

    if action == 'approve':
        say = (f'Your campaign {promo.pk} was approved. {_coins(taken)} coins were taken and it is now '
               f'running.' if taken else f'Your campaign {promo.pk} was approved and is running.')
    elif action == 'reject' and not refund:
        say = f'Your campaign {promo.pk} was refused before it ran, so no coins were taken: {reason}'
    else:
        say = {
            'reject': f'Your campaign {promo.pk} was refused: {reason}',
            'pause': f'Your campaign {promo.pk} was paused by the platform.',
            'resume': f'Your campaign {promo.pk} is running again.',
            'stop': f'Your campaign {promo.pk} was stopped: {reason}',
        }[action]
    notify(promo.owner, actor, 'promotion', say[:240], 'promotion', promo.pk)
    try:
        from apps.common import pulse
        pulse.to_user(promo.owner_id, 'promotion', id=str(promo.pk), status=promo.status,
                      starts_at=promo.starts_at, ends_at=promo.ends_at)
        pulse.to_staff('promotion', id=str(promo.pk), status=promo.status)
        if taken or refund:
            balance = Wallet.objects.filter(user_id=promo.owner_id).values_list('balance', flat=True).first()
            if balance is not None:
                pulse.to_user(promo.owner_id, 'coins', balance=balance)
    except Exception:  # noqa: BLE001 - the wire is a courtesy, the decision is already made
        pass
    money = (f'{_coins(taken)} coins taken on approval' if taken
             else f'{_coins(refund)} coins refunded' if refund else 'no coins moved')
    record(actor, f'promo_{action}', f'promotion:{promo.pk}',
           f'{promo.target_type}:{promo.target_id}, budget {_coins(budget)}, {money}'
           + (f', {reason}' if reason else ''))
    letter = _letter(promo, action, reason, refund, taken)
    if letter:
        letter['support'] = money_context()
        queue_event_email(promo.owner.email, **letter)
    return 200, {
        'detail': _said(action, promo, refund, taken),
        'campaign': row(promo, entry),
        'charged': str(taken),
        'refunded': str(refund),
        'reviews': reviews(promo.pk),
        'mail': _mail_note(bool(letter)),
    }


def _mail_note(queued):
    """Empty when the letter can travel; the reason it cannot when it cannot."""
    problem = mail_delivery_problem() if queued else ''
    return '' if not problem else ('The owner was notified in the app, but the email was NOT sent. '
                                   + problem)


def _letter(promo, action, reason, refund, taken=Decimal('0')):
    """The email that answers a campaign decision, or nothing when there is no news.

    Every verb the desk can pull is covered, because the in-app bell is the only
    other channel and a campaign that was refused while its owner slept is exactly
    the letter worth posting.
    """
    pack = package_by_id(promo.package)
    common = {
        'details': [
            ('Campaign', f'#{promo.pk}'),
            ('Package', pack['name'] if pack else promo.package or 'Custom budget'),
            ('Budget', f'{promo.budget} coins'),
            ('Promoted content', promo.target_type.title()),
        ],
        'cta_label': 'View your promotion',
        'cta_path': '/wallet/promotions',
    }
    if action == 'approve':
        return {
            'subject': f'Exposing promotion {promo.pk} approved',
            'heading': 'Your promotion is approved',
            'message': 'The Exposing team has approved your promotion. The coins for it have now left '
                       'your wallet and the campaign is running in the feed.',
            'details': common['details'][:2] + [
                ('Coins taken', f'{_coins(taken if taken else promo.budget)} coins'),
                ('Promoted content', promo.target_type.title()),
                ('Runs until', promo.ends_at.strftime('%d %b %Y') if promo.ends_at else 'until you end it'),
            ],
            'footnote': 'The approval is when the payment happened, ordering only reserved the campaign.',
            'cta_label': common['cta_label'],
            'cta_path': common['cta_path'],
        }
    if action == 'reject':
        return {
            'subject': f'Exposing promotion {promo.pk} was refused',
            'heading': 'The campaign did not pass review',
            'message': f'Your campaign {promo.pk} was refused. Reason: {reason or "not stated"}. '
                       + (f'{refund} coins were returned to your wallet.' if refund
                          else 'No coins were taken, because the campaign never started.'),
            'footnote': 'You can edit the campaign and send it for review again.',
            **common,
        }
    if action in ('pause', 'resume'):
        return {
            'subject': f'Exposing promotion {promo.pk} {"paused" if action == "pause" else "running again"}',
            'heading': 'Your promotion is paused' if action == 'pause' else 'Your promotion is live again',
            'message': (f'Your campaign {promo.pk} was paused by the platform.'
                        if action == 'pause' else f'Your campaign {promo.pk} is running again.'),
            'footnote': 'Nothing new was charged for this change.',
            **common,
        }
    if action == 'stop':
        return {
            'subject': f'Exposing promotion {promo.pk} was stopped',
            'heading': 'The campaign has ended',
            'message': f'Your campaign {promo.pk} was stopped. Reason: {reason or "not stated"}. '
                       + (f'{refund} coins were returned to your wallet.' if refund
                          else 'No coins were returned for this run.'),
            'footnote': 'The numbers it gathered stay on the campaign page.',
            **common,
        }
    return None


def algorithm():
    """The dials the feed reads, with who last turned each one."""
    lines = [item for item in settings_store.lines_group('promo') if item['key'] != PACKAGES]
    values = {item['key']: item['value'] for item in lines}
    return {
        'lines': lines,
        'weights': {key: values[key] for key in WEIGHTS},
        'target': values['promo_weight_target'],
        'floor': values['algo_relevance_floor'],
        'caps': {'daily': values['promo_daily_cap'], 'repeat': values['promo_repeat_limit'],
                 'gap': values['promo_organic_gap']},
        'global_pause': bool(values[SWITCH]),
        'packages': packages(),
        'shipped': not is_edited(),
    }


def write_algorithm(actor, posted):
    """Turn the dials. Only what came back is written, so the audit row names the
    knobs that actually moved instead of everything the desk had open."""
    cached = settings_store.cached()
    updates, bad = {}, []
    for key, value in (posted or {}).items():
        if key not in TURNTABLES:
            continue
        spec = cached[key]
        if spec['type'] == 'bool':
            updates[key] = '1' if str(value).strip().lower() in ('1', 'true', 'yes', 'on') else ''
            continue
        if str(value).strip() == '':
            updates[key] = ''
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            bad.append(f'{spec["label"]} has to be a number.')
            continue
        if number < 0:
            bad.append(f'{spec["label"]} cannot be negative.')
            continue
        if number > 9999:
            bad.append(f'{spec["label"]} is far past any number this desk means.')
            continue
        updates[key] = str(int(number)) if spec['type'] == 'int' else str(number)
    if bad:
        return 400, {'errors': bad, 'detail': ' '.join(bad)}
    if not updates:
        return 400, {'detail': 'Nothing to save, no dial has been turned.'}
    settings_store.write(actor, updates)
    # A switch has to be named with the state it was left in. "Saved pause every
    # promotion" is read the same way whether reach was stopped or put back, and the
    # one dial this desk is dangerous about is exactly the one that flips both ways.
    labels = [cached[key]['label'] if cached[key]['type'] != 'bool'
              else f'{cached[key]["label"]} is {"on" if updates[key] else "off"}'
              for key in updates]
    record(actor, 'promotion_algorithm', 'promotion reach controls',
           'Changed ' + ', '.join(label.lower() for label in labels) + '.')
    return 200, {
        'detail': 'Saved ' + ', '.join(label.lower() for label in labels)
                  + '. The feed reads the new numbers on its next page.',
        'changed': list(updates),
    }


def public_config():
    """What the member site needs to honour these dials, no login, no seat."""
    tuned = algorithm()
    return {
        'weights': tuned['weights'],
        'target': tuned['target'],
        'floor': tuned['floor'],
        'caps': tuned['caps'],
        'global_pause': tuned['global_pause'],
        'packages': tuned['packages'],
        'packages_edited': not tuned['shipped'],
    }
