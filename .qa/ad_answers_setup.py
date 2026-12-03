"""Two seats and one live campaign, for the ad-answer walk in admin/qa.

The client's complaint was that a reader who answered an advert left no mark: the
message they typed never reached the campaign's tally and neither did the profile they
went to look at. Proving the fix means a real reader being served a real card, so this
writes the smallest scene that can do it: a payer with an approved, running campaign
over one of their own posts, a stranger allowed to see it, and the console's own dials
set so the feed actually places the card.

    backend/.venv/Scripts/python.exe .qa/ad_answers_setup.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), 'backend'))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'exposing.settings')
os.environ.setdefault('POSTGRES_DB', 'exposing_ss_probe')

import django  # noqa: E402

django.setup()

from django.utils import timezone  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.adminpanel import settings_store  # noqa: E402
from apps.adminpanel.models import PromoReview  # noqa: E402
from apps.posts.models import Post  # noqa: E402
from apps.profiles.models import Profile  # noqa: E402
from apps.promotions.models import PromoEvent, PromoImpression, Promotion  # noqa: E402

PASSWORD = 'exposing-demo-1'


def seat(username, email, **fields):
    user, _ = User.objects.get_or_create(
        username=username, defaults={'email': email, **fields},
    )
    user.email = email
    user.email_verified = True
    user.is_active = True
    user.seeded = False
    user.password_reset_token = ''
    user.failed_attempts = 0
    user.date_of_birth = fields.get('date_of_birth', '1998-05-05')
    for key, value in fields.items():
        setattr(user, key, value)
    user.set_password(PASSWORD)
    user.save()
    # The owner of a walking-about seat switches the new-device code off at their own
    # door, so the probe signs in the way a returning person on their own laptop does.
    profile, _ = Profile.objects.get_or_create(user=user)
    profile.two_step = False
    profile.save(update_fields=['two_step'])
    return user


payer = seat('qa_ad_payer', 'qa.ad.payer@exposing.test', country='Nepal', city='Kathmandu')
reader = seat('qa_ad_reader', 'qa.ad.reader@exposing.test', country='Nepal', city='Lalitpur')

post, made = Post.objects.get_or_create(
    author=payer,
    defaults={'text': 'Handmade brass singing bowls, cast in Patan. Ask me anything.',
              'category': 'Crafts', 'audience': 'public'},
)
if made:
    post.text = 'Handmade brass singing bowls, cast in Patan. Ask me anything.'
    post.category = 'Crafts'
    post.audience = 'public'
post.hidden = False
post.removed = False
post.purged_at = None
post.created_at = timezone.now()
post.save()

promo, _ = Promotion.objects.get_or_create(
    owner=payer, target_type=Promotion.Target.POST, target_id=str(post.id),
    defaults={'budget': '60', 'status': Promotion.Status.PENDING,
              'age_min': 13, 'age_max': 65, 'category': 'Crafts'},
)
promo.status = Promotion.Status.ACTIVE
promo.age_min = 13
promo.age_max = 65
promo.country = ''
promo.cities = []
promo.category = 'Crafts'
promo.starts_at = timezone.now() - timezone.timedelta(hours=2)
promo.ends_at = None
promo.save()

# A seat signed it off, so the campaign sits where a running one sits: under
# "Signed off and running" on the desk, not in the pile waiting for a decision.
desk = User.objects.filter(username='qa_client').first() or payer
PromoReview.objects.get_or_create(
    promotion=promo, action=PromoReview.Action.APPROVE,
    defaults={'actor': desk, 'reason': 'walk-through campaign'},
)

# One campaign is competing for the slot at a time: the walks older rows are ended so
# the card the reader meets is the one this scene bought.
Promotion.objects.exclude(pk=promo.pk).update(status=Promotion.Status.ENDED)

# Every walk starts from a flat ledger, because each check asks whether a number rose.
PromoEvent.objects.filter(promotion=promo).delete()
PromoImpression.objects.filter(promotion__in=Promotion.objects.filter(owner=payer)).delete()
Promotion.objects.filter(pk=promo.pk).update(impressions=0, clicks=0, profile_visits=0, messages=0)
promo.refresh_from_db()

# The desk's own dials, so the card is placed the way a live run places it.
settings_store.write(None, {
    'promo_global_pause': 'false',
    'promo_organic_gap': '3',
    'promo_daily_cap': '20',
    'promo_repeat_limit': '3',
    'promo_weight_target': '60',
})
# Messages have to be open: the walk ends with a sentence leaving the composer.
settings_store.write(None, {'feature_messages': 'true', 'feature_promotion': 'true'})

print(f'payer {payer.username} ({payer.id}) reader {reader.username} ({reader.id})')
print(f'post {post.id} promo {promo.id} status {promo.status} '
      f'imp {promo.impressions} clk {promo.clicks} profile {promo.profile_visits} msg {promo.messages}')
