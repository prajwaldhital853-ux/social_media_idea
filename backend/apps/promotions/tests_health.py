"""Contract 6.8, read back: does the reach a payer bought actually happen?

Every trouble this site has had with paid placement was a desk setting that stops the
feed choosing without saying so. A platform-wide pause, a gap wider than one page of
posts, an audience band nobody in the country falls inside, a campaign still wearing
"live" three days after its own end date: none of those raise an error, because the
feed is behaving exactly as told. The payer is the one who finds out, by asking why
nobody saw their post.

So these tests do not check that the platform works. They check that the check names
each break, in the words a seat can act on, and that it stays quiet when nothing is
wrong. The second half matters as much as the first: a desk that cries wolf on a
healthy run gets ignored, and the one real failure then goes unread too.
"""

import json
from datetime import timedelta
from unittest import mock

from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone

from apps.accounts.models import User
from apps.adminpanel import settings_store
from apps.marketplace.models import Listing
from apps.posts.models import Post
from apps.profiles.models import Profile

from . import health
from .models import Promotion, PromoImpression


def member(name, **extra):
    """An account that exists, and never needs to sign in.

    The check asks a member three facts and nothing else, so a pool is rows rather
    than passwords: `make_user` would spend the test run hashing credentials no
    request in this file ever needs.
    """
    body = {'date_of_birth': '1998-04-12', 'country': 'Nepal', 'city': 'Kathmandu',
            'email_verified': True}
    body.update(extra)
    return User.objects.create(username=name, email=f'{name}@test.local', **body)


class HealthTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = member('reach_owner')
        cls.reader = member('reach_reader')
        cls.crowd = [member(f'reach_person{i}') for i in range(12)]
        cls.post = Post.objects.create(author=cls.owner, text='promoted studio reel',
                                       audience='public', category='Outdoors')

    def setUp(self):
        cache.clear()
        self.promo = self.running()
        self.serve(self.promo, self.reader)

    def running(self, **extra):
        """A campaign a seat has approved, mid-run, on a post that can be shown."""
        now = timezone.now()
        body = {'owner': self.owner, 'target_type': 'post', 'target_id': str(self.post.pk),
                'category': 'Outdoors', 'age_min': 18, 'age_max': 40, 'country': 'Nepal',
                'package': 'pk_starter', 'budget': 100, 'status': Promotion.Status.ACTIVE,
                'starts_at': now - timedelta(days=1), 'ends_at': now + timedelta(days=2)}
        body.update(extra)
        return Promotion.objects.create(**body)

    def serve(self, promo, *viewers):
        """Write the ledger the way a page that showed the card would have."""
        for viewer in viewers:
            PromoImpression.objects.create(promotion=promo, viewer=viewer,
                                           day=timezone.now().date())

    def report(self):
        return health.report()

    def row(self, promo=None):
        wanted = (promo or self.promo).pk
        return next(item for item in self.report()['campaigns'] if item['id'] == wanted)

    def checks(self, promo=None):
        return {item['key']: item for item in self.row(promo)['checks']}

    def platform(self):
        return {item['key']: item for item in self.report()['platform']}


class HealthyRunTests(HealthTestCase):
    def test_a_run_that_works_is_reported_as_working(self):
        out = self.report()
        self.assertTrue(out['ok'])
        self.assertEqual(out['counts']['live'], 1)
        self.assertEqual(out['counts']['broken'], 0)
        self.assertEqual(out['counts']['warned'], 0, 'a healthy campaign is not dressed up as trouble')
        row = out['campaigns'][0]
        self.assertEqual(row['level'], 'ok')
        self.assertEqual(row['label'], 'promoted studio reel', 'the seat reads what is being sold')
        self.assertEqual(row['audience'], len(self.crowd) + 2)
        self.assertEqual(row['served_recent'], 1)
        self.assertEqual(out['dial']['page_rows'], health.PAGE_ROWS)

    def test_demo_profiles_and_locked_accounts_are_not_an_audience(self):
        member('reach_demo', seeded=True)
        member('reach_locked', suspended_until=timezone.now() + timedelta(days=2))
        out = self.report()
        # Those two accounts are refused at the sign-in doors, so neither can ever be
        # handed a card: counting them would let a campaign look sold to a crowd that
        # does not exist.
        self.assertEqual(out['counts']['members'], len(self.crowd) + 2)
        self.assertEqual(out['campaigns'][0]['audience'], len(self.crowd) + 2)

    def test_the_audience_is_printed_in_the_words_the_payer_asked_for(self):
        aimed = Promotion.objects.create(owner=self.owner, target_id=str(self.post.pk),
                                         age_min=20, age_max=35, country='Nepal',
                                         cities=['Kathmandu', 'Lalitpur'])
        self.assertEqual(health.audience_words(aimed),
                         '20 to 35 years old, in Nepal, in Kathmandu, Lalitpur')
        wide = Promotion.objects.create(owner=self.owner, target_id=str(self.post.pk))
        self.assertEqual(health.audience_words(wide), 'everybody on the site')

    def test_a_screen_wears_the_worst_thing_found(self):
        self.assertEqual(health.worst([{'level': 'ok'}, {'level': 'warn'}, {'level': 'bad'}]), 'bad')
        self.assertEqual(health.worst([{'level': 'ok'}, {'level': 'warn'}]), 'warn')
        self.assertEqual(health.worst([]), 'ok')


class PlatformDialTests(HealthTestCase):
    """The three dials that stop every campaign at once, and the door that closes buying."""

    def test_a_platform_wide_pause_is_named_as_the_reason_nothing_shows(self):
        settings_store.write(None, {'promo_global_pause': True})
        line = self.platform()['paused']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('whole platform', line['text'])
        self.assertIn('switch', line['fix'].lower())
        self.assertFalse(self.report()['ok'])

    def test_a_zero_daily_cap_stops_the_feed_choosing_anything(self):
        settings_store.write(None, {'promo_daily_cap': 0})
        self.assertEqual(self.platform()['daily']['level'], 'bad')
        self.assertFalse(self.report()['ok'])

    def test_a_gap_nobody_can_wait_out_is_warned_rather_than_hidden(self):
        settings_store.write(None, {'promo_organic_gap': 30})
        line = self.platform()['gap']
        self.assertEqual(line['level'], 'warn')
        self.assertIn('30', line['text'])
        self.assertIn(str(health.PAGE_ROWS), line['text'], 'the page it cannot fit is named')
        self.assertTrue(self.report()['ok'], 'a warn does not read as a broken platform')

    def test_closing_the_promotions_door_warns_without_stopping_a_run(self):
        settings_store.write(None, {'feature_promotion': False})
        line = self.platform()['feature']
        self.assertEqual(line['level'], 'warn')
        self.assertIn('turned off', line['text'].lower())
        self.assertNotIn('paused', self.platform())

    def test_a_platform_that_stopped_serving_after_serving_is_an_error(self):
        # The ledger had cards in it and then went quiet while campaigns kept running:
        # this is the shape the whole incident had, and nothing else on the desk said so.
        PromoImpression.objects.update(served_at=timezone.now() - timedelta(days=3))
        line = self.platform()['silent']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('1 day', line['text'])
        self.assertFalse(self.report()['ok'])

    def test_a_ledger_that_has_never_written_is_quiet_and_not_broken(self):
        PromoImpression.objects.all().delete()
        line = self.platform()['never']
        self.assertEqual(line['level'], 'warn')
        self.assertTrue(self.report()['ok'], 'a site nobody has read yet is not a broken site')

    def test_a_platform_with_nothing_running_says_so_rather_than_failing(self):
        Promotion.objects.all().delete()
        out = self.report()
        self.assertTrue(out['ok'])
        self.assertEqual(out['counts']['live'], 0)
        self.assertEqual(self.platform()['none']['level'], 'ok')
        self.assertEqual(out['campaigns'], [])

    def test_only_the_newest_campaigns_are_read_and_the_rest_is_said_out_loud(self):
        self.running(target_id=str(Post.objects.create(
            author=self.owner, text='a second reel', audience='public').pk))
        with mock.patch.object(health, 'CAMPAIGNS', 1):
            out = self.report()
        self.assertEqual(out['counts']['live'], 2)
        self.assertEqual(out['counts']['checked'], 1)
        self.assertEqual(out['platform'][-1]['key'], 'capped')
        self.assertIn('newest 1', out['platform'][-1]['text'])


class CampaignBreakTests(HealthTestCase):
    """Each way one campaign can take coins and show nothing."""

    def test_a_taken_down_advert_is_named(self):
        self.post.status = Post.Status.REMOVED
        self.post.save(update_fields=['status'])
        line = self.checks()['hidden']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('removed', line['text'])
        self.assertNotIn('quiet', self.checks(), 'the reason it is silent has already been said')

    def test_an_advert_that_no_longer_exists_is_named(self):
        self.post.delete()
        line = self.checks()['target']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('not on the platform', line['text'])

    def test_an_advert_whose_author_was_locked_out_is_named(self):
        self.post.delete()
        seller = member('reach_seller')
        their_post = Post.objects.create(author=seller, text='their shop reel', audience='public')
        seller.suspended_until = timezone.now() + timedelta(days=5)
        seller.save(update_fields=['suspended_until'])
        promo = self.running(target_id=str(their_post.pk))
        self.assertEqual(self.checks(promo)['suspended']['level'], 'bad')

    def test_an_advert_pointing_at_nothing_readable_is_named(self):
        promo = self.running(target_id='not-a-number')
        out = self.report()
        row = next(item for item in out['campaigns'] if item['id'] == promo.pk)
        self.assertEqual([item['key'] for item in row['checks']], ['target'])
        self.assertEqual(row['level'], 'bad')
        self.assertFalse(out['ok'])

    def test_a_followers_only_advert_reaches_no_strangers(self):
        self.post.audience = Post.Audience.FOLLOWERS
        self.post.save(update_fields=['audience'])
        self.assertEqual(self.checks()['closed']['level'], 'warn')

    def test_a_private_author_closes_the_door_the_coins_were_bought_through(self):
        profile = Profile.objects.get(user=self.owner)
        profile.is_private = True
        profile.save(update_fields=['is_private'])
        self.assertEqual(self.checks()['closed']['level'], 'warn')

    def test_a_run_past_its_own_end_date_is_named(self):
        promo = self.running(ends_at=timezone.now() - timedelta(hours=2),
                             target_id=str(Post.objects.create(
                                 author=self.owner, text='another reel', audience='public').pk))
        line = self.checks(promo)['over']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('still marked active', line['text'])

    def test_a_live_run_nobody_took_coins_for_is_named(self):
        promo = self.running(starts_at=None, target_id=str(Post.objects.create(
            author=self.owner, text='free reel', audience='public').pk))
        line = self.checks(promo)['unapproved']
        self.assertEqual(line['level'], 'warn')
        self.assertIn('nobody bought', line['text'])

    def test_an_audience_no_member_can_fit_is_an_error(self):
        seller = member('reach_seller')
        their_post = Post.objects.create(author=seller, text='their shop reel', audience='public')
        self.owner.suspended_until = timezone.now() + timedelta(days=3)
        self.owner.save(update_fields=['suspended_until'])
        promo = self.running(target_id=str(their_post.pk), cities=['Bharatpur'])
        line = self.checks(promo)['audience']
        self.assertEqual(line['level'], 'bad')
        self.assertIn('Bharatpur', line['text'], 'the seat is told which filter emptied the room')

    def test_a_thin_audience_is_printed_with_the_numbers_behind_it(self):
        for i in range(3):
            member(f'reach_pokhara{i}', city='Pokhara')
        promo = self.running(cities=['Pokhara'])
        out = self.report()
        row = next(item for item in out['campaigns'] if item['id'] == promo.pk)
        line = next(item for item in row['checks'] if item['key'] == 'thin')
        self.assertEqual(line['level'], 'warn')
        self.assertEqual(row['audience'], 4, 'the three who live there, plus the payer')
        self.assertIn('Only 4 of', line['text'], 'the payer is told how few can meet the card')
        self.assertIn(f"of the {out['counts']['members']} members", line['text'],
                      'and what that four was counted against')
        self.assertIn('Pokhara', line['text'], 'the filter that emptied it is named')

    def test_a_blank_country_costs_the_audience_point_and_nothing_else(self):
        member('reach_blank', country='')
        line = self.checks()['unanswered']
        self.assertEqual(line['level'], 'warn')
        self.assertIn('never told the site their country', line['text'])

    def test_a_spent_reach_promise_stops_the_run(self):
        settings_store.write(None, {'promo_packages': json.dumps([
            {'id': 'pk_starter', 'name': 'Starter', 'coins': 100, 'days': 3, 'reach_max': 2},
        ])})
        self.serve(self.promo, *self.crowd[:2])
        line = self.checks()['spent']
        self.assertEqual(line['level'], 'warn')
        self.assertIn('3 people', line['text'])
        self.assertEqual(self.row()['promise'], 2)
        self.assertEqual(self.row()['reached'], 3)

    def test_a_campaign_nobody_has_been_handed_is_asked_about(self):
        promo = self.running(target_id=str(Post.objects.create(
            author=self.owner, text='unread reel', audience='public').pk))
        PromoImpression.objects.all().delete()
        line = self.checks(promo)['quiet']
        self.assertEqual(line['level'], 'warn')
        self.assertIn(f'{len(self.crowd) + 2} members fit', line['text'])

    def test_a_listing_campaign_is_checked_against_the_offer(self):
        offer = Listing.objects.create(seller=self.owner, title='a used bicycle', price=4000)
        offer.status = Listing.Status.REMOVED
        offer.save(update_fields=['status'])
        promo = self.running(target_type='listing', target_id=str(offer.pk))
        self.assertEqual(self.checks(promo)['hidden']['level'], 'bad')
        self.assertIn('offer', self.checks(promo)['hidden']['text'])
