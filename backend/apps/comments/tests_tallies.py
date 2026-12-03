"""Every door that moves a comment row has to move the stored tallies with it.

Each number the columns carry is checked against the rows themselves
(`comment_totals`, `media_totals`, `reply_totals`), which is the same rule a card
used to follow on every read. The columns are the fast answer and the rows are
the true one, so a door that forgets to write shows up here as a disagreement
rather than as a card wearing yesterday's count in production.
"""

from django.db import connection
from django.test import TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext

from apps.adminpanel import review
from apps.comments import tallies
from apps.comments.models import Comment
from apps.common.api import comment_totals, media_totals, reply_totals
from apps.common.testutils import auth_client, make_user, run_threads
from apps.posts.models import Post, PostMedia
from apps.posts.serializers import PostSerializer


class DoorTests(TestCase):
    def setUp(self):
        self.author = make_user('tallyauthor')
        self.member = make_user('tallymember')
        self.mod = make_user('tallymod', is_staff=True)
        self.post = Post.objects.create(author=self.author, text='a post', audience='public')
        for position in range(3):
            PostMedia.objects.create(post=self.post, position=position, kind='image',
                                     url=f'https://x.test/{position}.jpg')
        self.cc = auth_client(self.member)
        self.ca = auth_client(self.author)

    def truth(self):
        return ({'post': comment_totals([self.post.pk]).get(str(self.post.pk), 0),
                 'photos': media_totals([self.post.pk]).get(str(self.post.pk), {}),
                 'replies': reply_totals([self.post.pk])})

    def columns(self):
        photos = {str(position): n for position, n in
                  PostMedia.objects.filter(post_id=self.post.pk).values_list('position', 'comment_count') if n}
        replies = {str(pk): n for pk, n in
                   Comment.objects.filter(post_id=self.post.pk).values_list('pk', 'reply_count') if n}
        return {'post': Post.objects.filter(pk=self.post.pk).values_list('comment_count', flat=True).first(),
                'photos': photos, 'replies': replies}

    def assert_parity(self, where):
        self.assertEqual(self.columns(), self.truth(), f'the columns disagree with the rows after {where}')

    def speak(self, text, **extra):
        return self.cc.post('/api/comments/', {'post': self.post.pk, 'text': text, **extra},
                            format='json')

    def test_the_member_door_moves_each_number_it_owns(self):
        on_photo = self.speak('first word', media_index=1)
        self.assertEqual(on_photo.status_code, 201)
        self.assertEqual(self.columns()['post'], 1)
        self.assertEqual(self.columns()['photos'], {'1': 1})
        self.assert_parity('a word on one picture')

        answer = self.speak('answering it', parent=on_photo.data['id'])
        self.assertEqual(answer.status_code, 201)
        # The door folds a reply onto its parent's picture, so the badge moves twice.
        self.assertEqual(self.columns()['photos'], {'1': 2})
        self.assertEqual(self.columns()['replies'], {str(on_photo.data['id']): 1})
        self.assert_parity('a reply under a picture word')

        self.assertEqual(self.cc.delete(f"/api/comments/{on_photo.data['id']}/").status_code, 204)
        self.assertEqual(self.columns()['post'], 0)
        self.assertEqual(self.columns()['photos'], {})
        self.assert_parity('the parent leaving with its reply')

    def test_a_desk_takedown_buries_the_thread_it_holds(self):
        root = self.speak('the row the desk takes').data['id']
        for text in ('first under it', 'second under it'):
            self.speak(text, parent=root)
        self.assertEqual(self.columns()['post'], 3)

        review.act('comment', root, self.mod, 'remove', reason='abuse')
        # The row leaves and the two replies stop being reachable through it. A
        # subtraction of one would leave the card wearing a thread nobody can open.
        self.assertEqual(self.columns()['post'], 0, 'the desk took one row and three of the tally')
        self.assert_parity('a desk takedown')

        review.act('comment', root, self.mod, 'restore')
        self.assertEqual(self.columns()['post'], 3)
        self.assert_parity('a desk restore')

    def test_releasing_a_held_row_brings_back_what_was_written_under_it(self):
        root = self.speak('held for review').data['id']
        Comment.objects.filter(pk=root).update(status=Comment.Status.HIDDEN)
        # A reply written while the row was held is invisible now and readable the
        # moment the desk releases it, so more than one returns.
        Comment.objects.create(post=self.post, author=self.author, parent_id=root, text='while held')
        self.assertEqual(self.truth()['post'], 0)

        review.act('comment', root, self.mod, 'release')
        self.assertEqual(self.columns()['post'], 2)
        self.assert_parity('a release')

    def test_an_edit_that_moves_a_row_heals_the_numbers_it_passed(self):
        root = self.speak('a word on the first picture', media_index=0).data['id']
        answer = self.speak('under it', parent=root).data['id']
        self.assertEqual(self.columns()['photos'], {'0': 2})

        moved = self.cc.patch(f'/api/comments/{answer}/', {'media_index': 2}, format='json')
        self.assertEqual(moved.status_code, 200)
        self.assertEqual(self.columns()['photos'], {'0': 1, '2': 1})
        self.assert_parity('a reply moved to another picture')

        words_only = self.cc.patch(f'/api/comments/{answer}/', {'text': 'same place, new words'},
                                   format='json')
        self.assertEqual(words_only.status_code, 200)
        self.assert_parity('an edit that only changed the words')

    def test_a_media_rebuild_moves_the_badges_with_the_pictures(self):
        self.speak('left on the third picture', media_index=2)
        rebuilt = self.ca.patch(f'/api/posts/{self.post.pk}/', {'media': [
            {'kind': 'image', 'url': 'https://x.test/old3.jpg'},
            {'kind': 'image', 'url': 'https://x.test/brand-new.jpg'},
            {'kind': 'image', 'url': 'https://x.test/old1.jpg'},
        ]}, format='json')
        self.assertEqual(rebuilt.status_code, 200)
        # The word stays at the place it was left in and that place still exists,
        # but the rows standing there now are new and born counting nothing. Only
        # the heal inside the edit hands the third picture its number back.
        self.assertEqual(self.columns()['photos'], {'2': 1})
        self.assert_parity('a rebuilt set of pictures')

    def test_the_periodic_heal_catches_a_row_written_past_the_doors(self):
        self.speak('written through the doors')
        stale = Comment.objects.create(post=self.post, author=self.member, text='written past them')
        self.assertEqual(self.columns()['post'], 1, 'an ORM write is not meant to move a column')
        self.assertEqual(self.truth()['post'], 2)

        tallies.reconcile([self.post.pk])
        self.assertEqual(self.columns()['post'], 2)
        self.assert_parity('a heal over one post')
        self.assertEqual(tallies.reconcile([self.post.pk]), {'posts': 0, 'photos': 0, 'replies': 0},
                         'a second run writes what is already true')

    def test_the_whole_table_heal_agrees_with_the_rows(self):
        root = self.speak('a thread').data['id']
        self.speak('under it', parent=root)
        other = Post.objects.create(author=self.author, text='a second post', audience='public')
        Comment.objects.filter(author=self.member).delete()
        self.assertNotEqual(self.columns()['post'], self.truth()['post'])

        totals = tallies.reconcile_all(chunk=1)
        self.assert_parity('a heal over every post')
        self.assertEqual(totals['checked'], 2)
        self.assertEqual(tallies.reconcile_all(chunk=1)['posts'], 0)
        self.assertEqual(self.columns(), {'post': 0, 'photos': {}, 'replies': {}})

    def test_an_account_purge_leaves_no_thread_wearing_a_number_it_lost(self):
        self.speak('a member spoke here')
        self.speak('and again', media_index=2)
        before = self.columns()
        self.assertEqual(before['post'], 2)

        # What the deletion doors do: name the posts that keep standing, let the
        # cascade take the rows, then tell those posts what they lost.
        threads = list(Comment.objects.filter(author=self.member)
                       .exclude(post__author=self.member)
                       .values_list('post_id', flat=True).distinct())
        self.member.delete()
        tallies.reconcile(threads)

        self.assertEqual(self.columns(), {'post': 0, 'photos': {}, 'replies': {}})
        self.assert_parity('an account deletion')


class FeedReadTests(TransactionTestCase):
    """A page of cards reads numbers, it does not ask the comment table for them."""

    def setUp(self):
        from rest_framework.test import APIRequestFactory

        author = make_user('pageauthor')
        reader = make_user('pagereader')
        self.factory = APIRequestFactory()
        self.posts = []
        for index in range(20):
            post = Post.objects.create(author=author, text=f'post {index}', audience='public')
            for position in range(3):
                PostMedia.objects.create(post=post, position=position, kind='image',
                                         url=f'https://x.test/{index}-{position}.jpg')
            for slot in range(4):
                root = Comment.objects.create(post=post, author=author, text=f'w{slot}',
                                              media_index=slot if slot < 3 else None)
                Comment.objects.create(post=post, author=reader, text='answer', parent=root,
                                       media_index=root.media_index)
            self.posts.append(post)
        tallies.reconcile([post.pk for post in self.posts])

    def test_no_query_on_a_page_of_cards_counts_comments(self):
        request = self.factory.get('/api/posts/')
        request.user = None
        with CaptureQueriesContext(connection) as captured:
            page = list(Post.objects.filter(pk__in=[post.pk for post in self.posts])
                        .select_related('author__profile').prefetch_related('media'))
            rows = PostSerializer(page, many=True, context={'request': request}).data
        comment_reads = [q['sql'] for q in captured.captured_queries if 'comments_comment' in q['sql']]
        self.assertEqual(comment_reads, [], 'a card still asks the comment table')

        self.assertEqual([row['comment_count'] for row in rows], [8] * 20)
        self.assertEqual([row['media'][0]['comment_count'] for row in rows], [2] * 20)
        self.assertEqual([row['media'][2]['comment_count'] for row in rows], [2] * 20)
        self.assertNotIn('comment_total', rows[0])
