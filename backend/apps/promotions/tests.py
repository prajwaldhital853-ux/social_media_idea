from decimal import Decimal

from django.core.cache import cache
from django.test import TestCase
from django.utils import timezone

from apps.common.testutils import auth_client, make_user
from apps.posts.models import Post
from apps.promotions.models import Promotion, PromoImpression
from apps.promotions.services import audience_matches, interest_score, promoted_for
from apps.reactions.models import Reaction
from apps.saved.models import SavedPost
from apps.wallet.models import apply


class PromotionTests(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = make_user('promoowner')
        self.match = make_user('promomatch', date_of_birth='1998-04-12', country='Nepal', city='Kathmandu')
        self.old = make_user('promoold', date_of_birth='1950-01-01', country='Nepal')
        self.foreign = make_user('promoforeign', date_of_birth='1998-04-12', country='India')
        self.post = Post.objects.create(author=self.owner, text='promote me', audience='public', category='Outdoors')
        self.co = auth_client(self.owner)
        apply(self.owner.wallet.pk, 'credit', 1000, 'seed')

    def promote(self, approve=True, **extra):
        """Order a campaign, and by default sign it off the way a seat does, so the
        tests below read a run rather than the queue. The coins move at approval."""
        body = {'target_type': 'post', 'target_id': str(self.post.pk), 'category': 'Outdoors', 'age_min': 18, 'age_max': 40, 'country': 'Nepal', 'budget': 100}
        body.update(extra)
        resp = self.co.post('/api/promotions/', body, format='json')
        if approve and resp.status_code == 201:
            self.sign_off(resp.data['id'])
        return resp

    def sign_off(self, pk):
        promo = Promotion.objects.get(pk=pk)
        promo.status = Promotion.Status.ACTIVE
        promo.starts_at = timezone.now()
        promo.save(update_fields=['status', 'starts_at'])
        if promo.budget:
            apply(promo.owner.wallet.pk, 'debit', promo.budget, f'Promotion {promo.pk} approved')
        return promo

    def test_create_waits_for_a_seat_and_moves_no_coins(self):
        resp = self.promote(approve=False)
        self.assertEqual(resp.status_code, 201)
        self.owner.wallet.refresh_from_db()
        self.assertEqual(self.owner.wallet.balance, Decimal('1000'), 'ordering buys nothing until a seat approves')
        self.assertEqual(resp.data['status'], 'pending')
        feed = auth_client(self.match).get('/api/feed/')
        self.assertTrue(all(not p.get('promoted') for p in feed.data['results']),
                        'an unapproved campaign is not in the feed')

    def test_overdraft_and_foreign_target_rejected(self):
        resp = self.promote(budget=5000)
        self.assertEqual(resp.status_code, 400)
        other_post = Post.objects.create(author=self.match, text='not mine', audience='public')
        resp = self.promote(target_id=str(other_post.pk), budget=10)
        self.assertEqual(resp.status_code, 400)

    def test_a_private_account_cannot_promote(self):
        self.owner.profile.is_private = True
        self.owner.profile.save(update_fields=['is_private'])
        resp = self.promote()
        self.assertEqual(resp.status_code, 400)
        self.owner.wallet.refresh_from_db()
        self.assertEqual(self.owner.wallet.balance, Decimal('1000'), 'a refused promotion costs nothing')

    def test_audience_matching(self):
        promo = Promotion.objects.create(owner=self.owner, target_type='post', target_id=str(self.post.pk), age_min=18, age_max=40, country='Nepal', status='active')
        self.assertTrue(audience_matches(promo, self.match))
        self.assertFalse(audience_matches(promo, self.old))
        self.assertFalse(audience_matches(promo, self.foreign))
        self.assertTrue(audience_matches(promo, self.owner))
        promo.cities = ['Pokhara']
        self.assertFalse(audience_matches(promo, self.match))

    def test_feed_targets_only_matching_users(self):
        for i in range(6):
            Post.objects.create(author=self.owner, text=f'filler {i}', audience='public')
        self.promote()
        feed_match = auth_client(self.match).get('/api/feed/')
        rows = feed_match.data['results']
        # The card waits out the gap the desk set, so the page opens with ordinary
        # posts and the advert takes its place in the middle of the walk.
        self.assertFalse(rows[0].get('promoted'))
        paid_at = next(i for i, r in enumerate(rows) if r.get('promoted'))
        self.assertEqual(paid_at, 4, 'the card lands mid-feed, not over the page')
        self.assertEqual(rows[paid_at]['id'], self.post.pk)
        self.assertEqual(PromoImpression.objects.filter(viewer=self.match).count(), 1)
        # The label follows the audience, not the row: a person the payer never bought
        # meets an ordinary post. A Promoted line over it reads to that member as a
        # campaign aimed at the wrong town, which is the complaint that costs a payer
        # their next order.
        for user in (self.old, self.foreign):
            feed = auth_client(user).get('/api/feed/')
            self.assertEqual([r['id'] for r in feed.data['results'] if r.get('promoted')], [],
                             'the paid line is worn only where the audience was bought')
            self.assertEqual(PromoImpression.objects.filter(viewer=user).count(), 0,
                             'no paid slot was metered to someone the campaign does not fit')

    def test_a_city_campaign_labels_only_the_city_it_bought(self):
        for i in range(6):
            Post.objects.create(author=self.owner, text=f'neighbour {i}', audience='public')
        self.promote(cities=['Pokhara'])
        # Kathmandu sits outside the town the payer named, so the row reads to that
        # member as somebody's ordinary post.
        rows = auth_client(self.match).get('/api/feed/').data['results']
        self.assertEqual([r['id'] for r in rows if r.get('promoted')], [],
                         'a Pokhara buy is not disclosed in Kathmandu')
        # The person in the town that was bought meets it as an advert and a metered slot.
        pokhara = make_user('promopokhara', date_of_birth='1998-04-12', country='Nepal', city='Pokhara')
        bought = auth_client(pokhara).get('/api/feed/').data['results']
        self.assertEqual([r['id'] for r in bought if r.get('promoted')], [self.post.pk])
        self.assertEqual(PromoImpression.objects.filter(viewer=pokhara).count(), 1)
        # A stranger has no town on file and the anonymous page is one cached answer,
        # so the disclosure stays on for them, and the payer still reads their own buy.
        guest = self.client.get('/api/feed/').data['results']
        self.assertIn(self.post.pk, [r['id'] for r in guest if r.get('promoted')])
        own = auth_client(self.owner).get(f'/api/posts/{self.post.pk}/').data
        self.assertTrue(own['promoted'], 'the seller reads their own advert as one')

    def test_a_gap_wider_than_a_page_still_delivers_the_card(self):
        from apps.adminpanel import settings_store
        # A desk can be set from the admin console with no page in front of it, and
        # a gap longer than one page of posts is unwaitable: the spacing rule alone
        # leaves the card nowhere, so every campaign on the site stops being sold
        # while still wearing its "Promoted" label.
        settings_store.write(None, {'promo_organic_gap': 30})
        for i in range(14):
            Post.objects.create(author=self.owner, text=f'filler {i}', audience='public')
        self.promote()
        rows = auth_client(self.match).get('/api/feed/').data['results']
        paid = [i for i, r in enumerate(rows) if r.get('promoted') and r['id'] == self.post.pk]
        self.assertEqual(paid, [len(rows) - 1], 'the owed card takes the last seat on the page')
        self.assertTrue(rows[paid[0]]['promo'], 'and it arrives as a paid card, not a walk row')
        self.assertEqual(PromoImpression.objects.filter(viewer=self.match).count(), 1,
                         'a card the reader met is a showing the payer bought')

    def test_a_campaign_meets_a_person_until_the_daily_cap_is_spent(self):
        for i in range(21):
            Post.objects.create(author=self.owner, text=f'filler {i}', audience='public')
        self.promote()
        client = auth_client(self.match)
        # The desk's daily cap is two showings, so the campaign holds a paid card on
        # this person's first two pages — the same advert, mid-feed again — and then
        # its seats for today are spent.
        first = client.get('/api/feed/')
        self.assertEqual([r['id'] for r in first.data['results'] if r.get('promoted')], [self.post.pk])
        second = client.get('/api/feed/?cursor=' + first.data['next_cursor'])
        self.assertEqual([r['id'] for r in second.data['results'] if r.get('promoted')], [self.post.pk])
        self.assertEqual(PromoImpression.objects.filter(viewer=self.match).count(), 2)
        # Cap spent: no more paid cards. The post sinks back into the ordinary walk
        # and keeps its label there — an unlabelled copy is how a promotion ends up
        # reading to its own payer as a chronological feed.
        third = client.get('/api/feed/?cursor=' + second.data['next_cursor'])
        walk = [r for r in third.data['results'] if r['id'] == self.post.pk]
        self.assertTrue(walk and walk[0]['promoted'], 'a served campaign stays disclosed')
        self.assertFalse(any(r.get('promoted') and r['id'] != self.post.pk
                             for r in third.data['results']))
        self.assertEqual(PromoImpression.objects.filter(viewer=self.match).count(), 2)

    def test_the_repeat_dial_ends_one_campaign_while_the_day_has_room(self):
        from apps.adminpanel import settings_store
        from apps.promotions.services import candidates
        settings_store.write(None, {'promo_repeat_limit': 1, 'promo_daily_cap': 5})
        for i in range(20):
            Post.objects.create(author=self.owner, text=f'filler {i}', audience='public')
        self.promote()
        client = auth_client(self.match)
        first = client.get('/api/feed/')
        self.assertEqual([r['id'] for r in first.data['results'] if r.get('promoted')], [self.post.pk])
        # One showing of this campaign per person per day, by the desk's dial, even
        # though the day's overall cap still has room for another page of cards.
        second = client.get('/api/feed/?cursor=' + first.data['next_cursor'])
        self.assertEqual([r for r in second.data['results'] if r.get('promoted')], [],
                         'the dial, not the day, spent this campaign')
        self.assertEqual(PromoImpression.objects.filter(viewer=self.match).count(), 1)
        self.assertLess(PromoImpression.objects.filter(
            viewer=self.match, day=timezone.now().date()).count(), 5)

    def test_interest_ranking(self):
        engaged = make_user('promoengaged', date_of_birth='1998-04-12', country='Nepal')
        for i in range(3):
            p = Post.objects.create(author=self.owner, text=f'outdoors {i}', audience='public', category='Outdoors')
            Reaction.objects.create(user=engaged, target_type='post', target_id=str(p.pk), kind='like')
            SavedPost.objects.create(user=engaged, post=p)
        low = self.promote(target_id=str(Post.objects.create(
            author=self.owner, text='travel spot', audience='public', category='Travel').pk),
            category='Travel', budget=50)
        high = self.promote(category='Outdoors', budget=50)
        self.assertEqual(low.status_code, 201)
        self.assertEqual(high.status_code, 201)
        ranked = promoted_for(engaged)
        self.assertEqual(ranked[0].pk, high.data['id'])
        self.assertGreater(interest_score(engaged, 'Outdoors'), interest_score(engaged, 'Travel'))

    def test_pause_resume_end_transitions(self):
        promo_id = self.promote().data['id']
        resp = self.co.post(f'/api/promotions/{promo_id}/pause/')
        self.assertEqual(resp.data['status'], 'paused')
        feed = auth_client(self.match).get('/api/feed/')
        self.assertTrue(all(not p.get('promoted') for p in feed.data['results']))
        resp = self.co.post(f'/api/promotions/{promo_id}/resume/')
        self.assertEqual(resp.data['status'], 'active')
        resp = self.co.post(f'/api/promotions/{promo_id}/end/')
        self.assertEqual(resp.data['status'], 'ended')
        resp = self.co.post(f'/api/promotions/{promo_id}/resume/')
        self.assertEqual(resp.status_code, 400)

    def test_only_owner_manages_promotion(self):
        promo_id = self.promote().data['id']
        resp = auth_client(self.match).post(f'/api/promotions/{promo_id}/pause/')
        self.assertEqual(resp.status_code, 404)
        resp = auth_client(self.match).get('/api/promotions/')
        self.assertEqual(resp.data['results'], [])


class PaidAnswerTests(TestCase):
    """What a reader did with a paid card has to land on the payer's own figures.

    A campaign is sold on four numbers, and the last two of them — how many readers
    went looking for the payer, and how many actually wrote to them — were the ones a
    client reported as never moving. The app could not always name the campaign behind
    the row it was showing, and a chat door that is not handed the campaign id has no
    way to guess which of the payer's runs started it. These tests walk the reader's
    real path: handed the card, opened the payer's page, wrote a sentence.
    """

    def setUp(self):
        cache.clear()
        self.seller = make_user('advertiser')
        self.reader = make_user('paidreader', date_of_birth='1996-02-02', country='Nepal', city='Kathmandu')
        self.post = Post.objects.create(author=self.seller, text='brass lamps for sale',
                                        audience='public', category='Outdoors')
        apply(self.seller.wallet.pk, 'credit', 2000, 'seed')
        self.view = auth_client(self.reader)

    def buy(self, target_type, target_id, **extra):
        """Order a run the way the payer does, then sign it off the way a seat does."""
        body = {'target_type': target_type, 'target_id': str(target_id), 'age_min': 18, 'age_max': 40,
                'country': 'Nepal', 'budget': 60}
        body.update(extra)
        out = auth_client(self.seller).post('/api/promotions/', body, format='json')
        self.assertEqual(out.status_code, 201, out.data)
        promo = Promotion.objects.get(pk=out.data['id'])
        promo.status = Promotion.Status.ACTIVE
        promo.starts_at = timezone.now()
        promo.save(update_fields=['status', 'starts_at'])
        return promo

    def ordinary_posts(self, count=6):
        for i in range(count):
            Post.objects.create(author=self.seller, text=f'ordinary {i}', audience='public')

    def test_the_served_card_names_the_campaign_that_bought_it(self):
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        rows = self.view.get('/api/feed/').data['results']
        paid = [row for row in rows if row.get('promoted')]
        self.assertEqual([row['id'] for row in paid], [self.post.pk])
        # Both shapes the client is allowed to read: the id on the row, and the card
        # whose figures the payer's own screen shows. Without one of them a tap on a
        # disclosed advert has nothing to be counted against.
        self.assertEqual(paid[0]['promo_id'], promo.pk)
        self.assertEqual(paid[0]['promo']['id'], promo.pk)
        self.assertEqual(PromoImpression.objects.filter(promotion=promo, viewer=self.reader).count(), 1)

    def test_a_reader_who_went_looking_for_the_payer_is_counted(self):
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        self.view.get('/api/feed/')
        out = self.view.post(f'/api/promotions/{promo.pk}/track/', {'event': 'profile'}, format='json')
        self.assertEqual(out.status_code, 200)
        self.assertEqual(out.data['profile_visits'], 1, 'the visit the payer was sold is on the row')
        promo.refresh_from_db()
        self.assertEqual(promo.profile_visits, 1)

    def test_a_message_written_out_of_the_card_is_credited_to_the_run(self):
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        self.view.get('/api/feed/')
        out = self.view.post(f'/api/messages/{self.seller.username}/',
                             {'text': 'is the lamp still available', 'promo': str(promo.pk)}, format='json')
        self.assertEqual(out.status_code, 201, out.data)
        promo.refresh_from_db()
        self.assertEqual(promo.messages, 1)

    def test_a_message_sent_from_the_payers_profile_is_credited_without_a_name(self):
        """The walk that leaves the advert by the author's name has no campaign to carry.

        The reader taps the payer's name, reads the profile, and writes from there —
        the profile page was never handed the campaign, so the message arrives with no
        `promo` at all. Only the ledger knows this person was paid to be here, so the
        ledger is what answers, and the payer's message count moves.
        """
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        self.view.get('/api/feed/')
        self.view.post(f'/api/promotions/{promo.pk}/track/', {'event': 'profile'}, format='json')
        out = self.view.post(f'/api/messages/{self.seller.username}/',
                             {'text': 'saw your post, tell me more'}, format='json')
        self.assertEqual(out.status_code, 201, out.data)
        promo.refresh_from_db()
        self.assertEqual(promo.messages, 1, 'a chat the paid card opened is the payer\'s result')
        self.assertEqual(promo.profile_visits, 1)

    def test_a_message_to_a_stranger_with_no_paid_card_names_nothing(self):
        """The fallback reads the ledger, so a payer who never showed this reader
        an advert has no row to find and no tally can move for them."""
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        out = self.view.post(f'/api/messages/{self.seller.username}/',
                             {'text': 'wrong number'}, format='json')
        self.assertEqual(out.status_code, 201)
        promo.refresh_from_db()
        self.assertEqual(promo.messages, 0)

    def test_the_marketplace_door_hands_over_the_campaign_too(self):
        """A listing ad is the same promise, and its row had nothing to send.

        The grid labelled the advert, the payer bought the run, and the chat opened
        from it carried no campaign — so the seller's message count sat at zero while
        readers were writing.
        """
        from apps.marketplace.models import Listing
        listing = Listing.objects.create(seller=self.seller, title='Brass lamp', price=1200,
                                         category='Home', location='Kathmandu', status='active')
        for i in range(6):
            Listing.objects.create(seller=self.seller, title=f'Ordinary {i}', price=100 + i,
                                   category='Home', location='Kathmandu', status='active')
        promo = self.buy('listing', listing.pk)
        rows = self.view.get('/api/marketplace/').data['results']
        paid = [row for row in rows if row.get('promoted')]
        self.assertEqual([row['id'] for row in paid], [listing.pk])
        self.assertEqual(paid[0]['promo']['id'], promo.pk, 'the row says which campaign bought it')
        self.view.post(f'/api/messages/{self.seller.username}/',
                       {'text': 'still there?', 'promo': str(paid[0]['promo']['id'])}, format='json')
        promo.refresh_from_db()
        self.assertEqual(promo.messages, 1, 'and a chat opened from it is billed to it')

    def test_a_chat_that_was_going_to_happen_anyway_credits_nothing(self):
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        out = self.view.post(f'/api/messages/{self.seller.username}/',
                             {'text': 'hello, we have never met', 'promo': str(promo.pk)}, format='json')
        self.assertEqual(out.status_code, 201)
        promo.refresh_from_db()
        self.assertEqual(promo.messages, 0, 'no paid card was ever handed to this reader')
        self.assertEqual(promo.profile_visits, 0)
        self.assertEqual(promo.impressions, 0)

    def test_an_answer_is_told_to_the_desk_as_well_as_to_the_payer(self):
        """A seat watching the queue has to see the number move without a reload."""
        from unittest import mock

        from apps.common import pulse
        self.ordinary_posts()
        promo = self.buy('post', self.post.pk)
        self.view.get('/api/feed/')
        with mock.patch.object(pulse, '_send') as sent:
            with self.captureOnCommitCallbacks(execute=True):
                self.view.post(f'/api/messages/{self.seller.username}/',
                               {'text': 'what about the brass one', 'promo': str(promo.pk)}, format='json')
        frames = [call.args[1] for call in sent.call_args_list
                  if call.args and call.args[0] == 'staff']
        self.assertTrue(any(frame.get('kind') == 'promo_metric' and frame.get('messages') == 1
                            for frame in frames),
                        'the desk is told the tally, not just the payer')
