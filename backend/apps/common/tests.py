import json
import os
import shutil
import tempfile
from decimal import Decimal
from unittest import mock

from django.conf import settings
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.mail import EmailMessage, EmailMultiAlternatives

from django.db import connection, transaction
from django.http import Http404
from django.test import Client, RequestFactory, TestCase, TransactionTestCase, override_settings
from django.test.utils import CaptureQueriesContext

from apps.common import media
from apps.common.emails import queue_event_email
from apps.common.mail import send_off_request
from apps.common.media import serve_media
from apps.common.models import MediaBlob
from apps.common.tasks import safe_link, send_branded_email
from apps.common.testutils import auth_client, make_user
from apps.follows.models import Follow
from apps.marketplace.models import Listing
from apps.posts.models import Post
from apps.promotions.models import Promotion
from apps.saved.models import SavedListing, SavedPost
from apps.wallet.models import apply

SYNC_KEYS = ('me', 'people', 'suggestions', 'follows', 'saves', 'promotions',
             'wallet', 'unread', 'config', 'server_time')


class SyncPayloadTests(TestCase):
    """One round-trip hydrates the whole client cache, so every key the client
    reads must actually be there — a missing field is a 500 in the browser."""

    def setUp(self):
        cache_user = make_user('syncone')
        self.user = cache_user
        self.other = make_user('synctwo')
        self.stranger = make_user('syncstranger')
        self.co = auth_client(cache_user)
        self.post = Post.objects.create(author=self.other, text='hello', audience='public')
        SavedPost.objects.create(user=cache_user, post=self.post)
        listing = Listing.objects.create(seller=self.other, title='bike', price=Decimal('400'), category='Bikes')
        self.listing = listing
        SavedListing.objects.create(user=cache_user, listing=listing)
        Follow.objects.create(follower=cache_user, followee=self.other, status=Follow.Status.ACCEPTED)
        Follow.objects.create(follower=self.other, followee=cache_user, status=Follow.Status.PENDING)
        # The stranger is only suggestible through a bridge: suggestions walk the
        # viewer's own graph, and nobody is pushed at a stranger for being popular.
        Follow.objects.create(follower=self.other, followee=self.stranger, status=Follow.Status.ACCEPTED)
        Promotion.objects.create(owner=cache_user, target_type='post', target_id=str(self.post.pk),
                                 category='Bikes', package='speed', budget=Decimal('100'), status='active')
        apply(cache_user.wallet.pk, 'credit', 250, 'seed')

    def test_payload_shape(self):
        resp = self.co.get('/api/sync/')
        self.assertEqual(resp.status_code, 200)
        for key in SYNC_KEYS:
            self.assertIn(key, resp.data)
        self.assertEqual(resp.data['me']['username'], 'syncone')
        self.assertEqual(resp.data['wallet']['balance'], 250)
        self.assertEqual(resp.data['saves'], {'posts': [self.post.pk], 'listings': [self.listing.pk]})
        self.assertEqual(resp.data['unread'], {'notifications': 0, 'messages': 0})
        self.assertIn('packages', resp.data['config'])

    def test_graph_edges_and_cards(self):
        data = self.co.get('/api/sync/').data
        edges = {edge['id']: edge for edge in data['follows']}
        self.assertEqual(len(edges), 2)
        for edge in edges.values():
            self.assertEqual(set(edge), {'id', 'follower', 'following', 'status', 'ts'})
        cards = {card['id']: card for card in data['people']}
        self.assertIn(self.other.pk, cards)
        for field in ('id', 'username', 'name', 'avatar_url', 'cover_url', 'bio', 'verified',
                      'is_private', 'followers', 'following', 'role'):
            self.assertIn(field, cards[self.other.pk])
        suggestions = {card['id'] for card in data['suggestions']}
        self.assertIn(self.stranger.pk, suggestions)
        self.assertNotIn(self.other.pk, suggestions)
        self.assertNotIn(self.user.pk, suggestions)
        self.assertIn(self.stranger.pk, cards)

    def test_promotions_and_me_are_readable(self):
        data = self.co.get('/api/sync/').data
        promo = data['promotions'][0]
        self.assertEqual(promo['package'], 'speed')
        self.assertEqual(promo['target_id'], str(self.post.pk))
        for field in ('id', 'owner', 'target_type', 'category', 'age_min', 'age_max',
                      'country', 'cities', 'budget', 'status', 'impressions', 'clicks',
                      'created_at', 'starts_at', 'ends_at'):
            self.assertIn(field, promo)
        for field in ('id', 'username', 'email', 'name', 'avatar', 'cover', 'bio', 'role',
                      'verified', 'emailVerified', 'provider', 'dob', 'country', 'city',
                      'private', 'twoStep', 'joined', 'coins', 'susp', 'lockedUntil'):
            self.assertIn(field, data['me'])

    def test_anonymous_is_rejected(self):
        self.assertEqual(self.client.get('/api/sync/').status_code, 401)


class MetaConfigTests(TestCase):
    """The SPA shows a sign-in button only when this server can finish the flow."""

    def test_meta_reports_real_capabilities(self):
        resp = self.client.get('/api/meta/')
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(resp.data['features']['googleLogin'])
        self.assertFalse(resp.data['features']['googleDemo'])
        self.assertEqual(resp.data['googleClientId'], '')
        self.assertIsNone(resp.data['demoGoogle'])

    @override_settings(DEBUG=True)
    def test_debug_server_offers_the_demo_google_identity(self):
        resp = self.client.get('/api/meta/')
        self.assertTrue(resp.data['features']['googleDemo'])
        self.assertEqual(resp.data['demoGoogle']['email'], 'guest@demo.test')

    @override_settings(GOOGLE_CLIENT_ID='apps-client-id')
    def test_configured_google_app_replaces_the_demo_offer(self):
        resp = self.client.get('/api/meta/')
        self.assertTrue(resp.data['features']['googleLogin'])
        self.assertFalse(resp.data['features']['googleDemo'])
        self.assertEqual(resp.data['googleClientId'], 'apps-client-id')


class MediaServingTests(TestCase):
    """Reels are seeked by tapping, which only works if /media answers Range
    requests. Tests run with DEBUG off, so these also prove a deployed build
    serves its own media rather than 404ing on every clip."""

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)
        os.makedirs(os.path.join(self.root, 'demo'))
        self.body = os.urandom(1000)
        with open(os.path.join(self.root, 'demo', 'clip.mp4'), 'wb') as handle:
            handle.write(self.body)

    def get(self, path, **extra):
        with override_settings(MEDIA_ROOT=self.root):
            response = self.client.get(path, **extra)
        # Reading a streaming response to the end is also what closes its file,
        # which matters on Windows where the temp folder cannot go away while a
        # handle is still open.
        if getattr(response, 'streaming', False):
            response.payload = b''.join(response.streaming_content)
        else:
            response.payload = response.content
        return response

    def test_serves_the_whole_file(self):
        response = self.get('/media/demo/clip.mp4')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response['Accept-Ranges'], 'bytes')
        self.assertEqual(response.payload, self.body)

    def test_serves_a_byte_range(self):
        response = self.get('/media/demo/clip.mp4', HTTP_RANGE='bytes=400-499')
        self.assertEqual(response.status_code, 206)
        self.assertEqual(response['Content-Range'], 'bytes 400-499/1000')
        self.assertEqual(response.payload, self.body[400:500])

    def test_serves_a_trailing_range(self):
        response = self.get('/media/demo/clip.mp4', HTTP_RANGE='bytes=-20')
        self.assertEqual(response.status_code, 206)
        self.assertEqual(response.payload, self.body[-20:])

    def test_rejects_a_range_past_the_end(self):
        response = self.get('/media/demo/clip.mp4', HTTP_RANGE='bytes=9000-')
        self.assertEqual(response.status_code, 416)
        self.assertEqual(response['Content-Range'], 'bytes */1000')

    def test_ignores_media_that_is_not_there(self):
        self.assertEqual(self.get('/media/demo/nope.mp4').status_code, 404)

    def test_refuses_to_serve_a_type_a_browser_would_run(self):
        with open(os.path.join(self.root, 'demo', 'page.html'), 'w') as handle:
            handle.write('<script>alert(1)</script>')
        self.assertEqual(self.get('/media/demo/page.html').status_code, 404)

    def test_refuses_to_walk_outside_the_media_root(self):
        with override_settings(MEDIA_ROOT=self.root):
            with self.assertRaises(Http404):
                serve_media(RequestFactory().get('/media/x'), '../../exposing/settings.py')


class MediaStoreTests(TestCase):
    """Which store an upload lands in, and that both still answer and both still go away.

    A row is what made a picture survive a rebuild on a host with no disk. A volume is
    what makes a picture cheap on a box that has one, because the proxy beside it can
    read the file itself. One environment name chooses between them, so both doors have
    to stay correct: bytes nobody can read back are a lost photo, and bytes a deletion
    leaves behind are somebody's face in a place no command reaches.
    """

    PNG = b'\x89PNG\r\n\x1a\n' + b'pixels'
    CLIP = b'\x00\x00\x00\x18ftypmp42' + b'frames'
    PDF = b'%PDF-1.4\nbody\n%%EOF'

    def setUp(self):
        self.root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.root)
        self.member = make_user('storemember')
        self.co = auth_client(self.member)

    def on_disk(self, **extra):
        return override_settings(
            MEDIA_STORE='disk', MEDIA_ROOT=self.root,
            STORAGES={**settings.STORAGES,
                      'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage',
                                  'OPTIONS': {'location': self.root, 'base_url': '/media/'}}},
            **extra)

    def speak(self, name, body, mime):
        response = self.co.post('/api/uploads/',
                                {'file': SimpleUploadedFile(name, body, content_type=mime)},
                                format='multipart')
        self.assertEqual(response.status_code, 201, response.data)
        return response.data['url']

    def key_of(self, url):
        return url.split('/media/', 1)[1]

    def read(self, response):
        """The bytes of an answer, which is also what closes the file behind it.

        A file on a volume leaves through a streaming response, and Windows will not
        let the temp folder go while a handle stays open on it.
        """
        if getattr(response, 'streaming', False):
            return b''.join(response.streaming_content)
        return response.content

    def test_a_picture_lands_on_the_volume_and_a_row_still_names_it(self):
        with self.on_disk():
            url = self.speak('cat.png', self.PNG, 'image/png')
            key = self.key_of(url)
            self.assertTrue(os.path.isfile(os.path.join(self.root, key)),
                            'the file the proxy is meant to read is not there')
            row = MediaBlob.objects.get(key=key)
            self.assertEqual(bytes(row.data), b'', 'the bytes went into the row as well')
            self.assertEqual(row.size, len(self.PNG))
            # A box without the proxy in place still answers its own media.
            response = self.client.get(url)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(self.read(response), self.PNG)
            self.assertEqual(response['Content-Type'], 'image/png')

    def test_a_clip_lands_there_too_rather_than_in_a_column(self):
        with self.on_disk():
            url = self.speak('reel.mp4', self.CLIP, 'video/mp4')
            key = self.key_of(url)
            with open(os.path.join(self.root, key), 'rb') as handle:
                self.assertEqual(handle.read(), self.CLIP)
            row = MediaBlob.objects.get(key=key)
            self.assertEqual(bytes(row.data), b'',
                             'a clip copied into a row is a TOAST write per upload and '
                             'a decompression per viewer')
            response = self.client.get(url, HTTP_RANGE='bytes=8-15')
            self.assertEqual(response.status_code, 206)
            self.assertEqual(self.read(response), self.CLIP[8:16])

    def test_a_receipt_stays_in_its_row_and_out_of_the_open_door(self):
        with self.on_disk():
            url = self.speak('slip.pdf', self.PDF, 'application/pdf')
            key = self.key_of(url)
            self.assertFalse(os.path.exists(os.path.join(self.root, key)),
                             'a bank slip must not sit where any file server reaches it')
            self.assertEqual(bytes(MediaBlob.objects.get(key=key).data), self.PDF)
            self.assertEqual(self.client.get(url).status_code, 404)

    def test_an_empty_row_never_answers_for_a_file_that_is_not_there(self):
        """The row is an inventory entry, so reading it as bytes would show a blank."""
        with self.on_disk():
            url = self.speak('dog.png', self.PNG, 'image/png')
            key = self.key_of(url)
            self.assertIsNone(media.blob_bytes(key))
            os.remove(os.path.join(self.root, key))
            self.assertEqual(self.client.get(url).status_code, 404)

    def test_forgetting_an_upload_takes_the_file_with_the_row(self):
        with self.on_disk():
            url = self.speak('me.png', self.PNG, 'image/png')
            key = self.key_of(url)
            media.forget([key, 'never-stored.png', ''])
            self.assertFalse(MediaBlob.objects.filter(key=key).exists())
            self.assertFalse(os.path.exists(os.path.join(self.root, key)))

    def test_a_box_that_was_never_given_a_volume_changes_its_mind_about_nothing(self):
        with override_settings(MEDIA_STORE='row', MEDIA_ROOT=self.root):
            url = self.speak('cat.png', self.PNG, 'image/png')
            key = self.key_of(url)
            self.assertEqual(bytes(MediaBlob.objects.get(key=key).data), self.PNG)
            self.assertFalse(os.path.exists(os.path.join(self.root, key)))
            self.assertEqual(self.client.get(url).status_code, 200)
            self.assertEqual(self.read(self.client.get(url)), self.PNG)


class RequestIdTests(TestCase):
    """A report of "the server could not finish that request" has to name the
    line in the log it came from, or the next hour is spent guessing."""

    def test_every_answer_carries_one(self):
        self.assertTrue(self.client.get('/api/meta/')['X-Request-Id'])

    def test_an_id_that_arrived_is_the_id_that_goes_back(self):
        resp = self.client.get('/api/meta/', HTTP_X_REQUEST_ID='render-trace-7f3a')
        self.assertEqual(resp['X-Request-Id'], 'render-trace-7f3a')

    def test_junk_in_that_header_is_ignored_not_reflected(self):
        sent = ('<script>alert(1)</script>' + '\n') * 10
        got = self.client.get('/api/meta/', HTTP_X_REQUEST_ID=sent)['X-Request-Id']
        self.assertNotIn('<', got)
        self.assertTrue(len(got) <= 64)

    def test_an_api_error_names_its_request_in_the_body(self):
        resp = self.client.get('/api/sync/')
        self.assertEqual(resp.status_code, 401)
        self.assertEqual(resp.data['request_id'], resp['X-Request-Id'])

    def test_a_crash_answers_with_json_an_id_and_no_html(self):
        # DEBUG off (as in a deploy) is when handler500 is the one answering.
        client = Client(raise_request_exception=False)
        with mock.patch('apps.common.health.probe', side_effect=RuntimeError('boom')):
            resp = client.get('/api/health/')
        self.assertEqual(resp.status_code, 500)
        self.assertEqual(resp['Content-Type'], 'application/json')
        self.assertTrue(resp.json()['request_id'])
        self.assertIn('server', resp.json()['detail'].lower())


class HealthTests(TestCase):
    """What the client polls to tell a sleeping server from a broken one, and
    what an operator reads to learn which database the accounts are really in."""

    def test_answers_signed_out(self):
        resp = self.client.get('/api/health/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['status'], 'ok')

    def test_names_the_database_instead_of_leaving_it_to_be_guessed(self):
        conf = settings.DATABASES['default']
        self.assertEqual(self.client.get('/api/health/').data['database'],
                         {'ok': True, 'engine': conf['ENGINE'].rsplit('.', 1)[-1], 'name': conf['NAME']})

    def test_says_whether_mail_goes_anywhere_and_who_eats_the_task(self):
        data = self.client.get('/api/health/').data
        # Tests swap in the locmem backend, so what is asserted is that a reader
        # can tell a provider from a sink — not which one this process happens to
        # be holding.
        self.assertEqual(data['email']['backend'], 'locmem.EmailBackend')
        self.assertFalse(data['email']['delivered'], 'a sink never reports delivery')
        self.assertTrue(data['worker']['eager'])
        self.assertIn('backend', data['cache'])

    def test_never_throttled(self):
        # A client retries this while it waits; a rate limit here would turn a
        # cold start into a wall.
        codes = {self.client.get('/api/health/').status_code for _ in range(130)}
        self.assertEqual(codes, {200})

    def test_a_dead_database_is_reported_not_raised(self):
        with mock.patch('apps.common.health.connection') as conn:
            conn.cursor.side_effect = RuntimeError('down')
            resp = self.client.get('/api/health/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['status'], 'degraded')
        self.assertFalse(resp.data['database']['ok'])


class PingTests(TestCase):
    """The keep-alive target: a cron fires at it every few minutes so the free
    instance never sleeps, and the browser polls it while waiting out a cold start.
    Both run unattended, so what matters is that it always answers and never costs
    anything — a probe that leans on the database would put the cron's own load on
    the service it is trying to keep awake."""

    def test_answers_signed_out(self):
        resp = self.client.get('/api/ping/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data, {'status': 'ok'})

    def test_a_head_monitor_gets_a_200_and_no_body(self):
        # Monitors that only want to know the port is open send HEAD, and DRF does
        # not allow it unless the view says so — a 405 there reads as downtime.
        resp = self.client.head('/api/ping/')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(len(resp.content), 0)

    def test_asks_the_database_for_nothing(self):
        with CaptureQueriesContext(connection) as queries:
            self.client.get('/api/ping/')
        self.assertEqual(len(queries), 0)

    def test_a_dead_database_does_not_stop_the_answer(self):
        # /api/health/ goes degraded here; the cron must keep firing or the whole
        # service falls asleep on top of the outage and stays down.
        with mock.patch('apps.common.health._database', return_value={'ok': False, 'error': 'OperationalError'}):
            self.assertEqual(self.client.get('/api/health/').data['status'], 'degraded')
        self.assertEqual(self.client.get('/api/ping/').status_code, 200)

    def test_never_throttled(self):
        codes = {self.client.get('/api/ping/').status_code for _ in range(130)}
        self.assertEqual(codes, {200})


class BeatScheduleTests(TestCase):
    """What runs on the server when no person opens a page.

    A beat entry naming a task that was never registered is the quietest failure this
    file can hold. The container starts, beat logs one line about the unknown task, and
    the box goes on never checking its own disk, which is exactly the outage the alert
    desk exists to catch. So these read the schedule out of the settings that ship and
    match it against the registry, instead of writing the names out a second time here.
    """

    def scheduled(self):
        from exposing.celery import app
        app.loader.import_default_modules()
        return app, settings.CELERY_BEAT_SCHEDULE

    def test_every_scheduled_name_is_a_task_the_worker_can_find(self):
        app, schedule = self.scheduled()
        self.assertIn('prune-expired-auth-rows', schedule)
        for name, entry in schedule.items():
            with self.subTest(name=name):
                self.assertIn(entry['task'], app.tasks,
                              f'beat will never run {entry["task"]}')
                # The publish sweep is the one clock allowed to tick under a minute: a
                # person who scheduled a post for 7:00 means it appears around 7:00, and a
                # pass reads at most a few dozen rows off an indexed (status, publish_at).
                self.assertTrue(entry['schedule'] >= 60 or name == 'publish-scheduled-posts',
                                f'{name} fires every {entry["schedule"]}s, which is a load of its own')

    def test_a_run_answers_with_json_the_result_backend_can_hold(self):
        # Celery complains into the log and skips the write when a return value will
        # not serialise, so a task that hands back model rows works and leaves nothing
        # to read afterwards: the beat container reports a success nobody can check.
        from apps.adminpanel.tasks import scan_alerts, sweep_proofs
        from apps.comments.tasks import heal_tallies
        from apps.posts.tasks import publish_scheduled_posts
        for name, body in (('scan_alerts', scan_alerts), ('sweep_proofs', sweep_proofs),
                           ('heal_tallies', heal_tallies),
                           ('publish_scheduled_posts', publish_scheduled_posts)):
            with self.subTest(name=name):
                self.assertTrue(json.dumps(body()).startswith('{'))

    def test_the_heal_finds_a_number_no_door_wrote(self):
        from apps.comments.models import Comment
        from apps.comments.tasks import heal_tallies
        from apps.posts.models import Post

        author = make_user('tallydrift')
        post = Post.objects.create(author=author, text='hello', audience='public')
        # Straight around the API door, which is the case the periodic heal is the net for.
        Comment.objects.create(author=author, post=post, text='uncounted', status='live')
        Post.objects.filter(pk=post.pk).update(comment_count=0)
        self.assertEqual(Post.objects.get(pk=post.pk).comment_count, 0)
        moved = heal_tallies()
        self.assertEqual(moved['posts'], 1)
        self.assertEqual(Post.objects.get(pk=post.pk).comment_count, 1)

    def test_the_scan_raises_a_condition_the_desk_has_not_been_told_about(self):
        from apps.adminpanel import alerts, settings_store
        from apps.adminpanel.models import AdminAlert
        from apps.adminpanel.tasks import scan_alerts

        # Two joins are not a wave. The threshold is the Admin's number, and the only
        # part being proved here is that the task runs the checks and keeps their answer.
        low = {**settings_store.values(), 'alert_signup_wave': 2}
        with mock.patch.object(settings_store, 'values', return_value=low):
            for number in range(2):
                make_user(f'rush{number}')
            self.assertEqual(AdminAlert.objects.filter(kind='signup_wave').count(), 0)
            raised = scan_alerts()
        self.assertGreaterEqual(raised['raised'], 1)
        self.assertTrue(AdminAlert.objects.filter(kind='signup_wave').exists(),
                        'a scan that raises nothing tells nobody about a bot fleet')


class LiveFrameTests(TransactionTestCase):
    """A live frame belongs after the commit it describes, not beside it.

    TransactionTestCase rather than TestCase because the whole promise is about a real
    commit: a test that never commits cannot tell a frame that waited from a frame that
    was dropped. The layer is a recorder instead of the in-memory one so nothing here
    depends on how long a receive is willing to wait for a message that never comes.
    """

    def setUp(self):
        from apps.common import pulse
        self.pulse = pulse
        self.sent = []

        async def group_send(group, message):
            self.sent.append((group, message['type'], message['frame']))

        layer = mock.Mock()
        layer.group_send = group_send
        patcher = mock.patch.object(pulse, 'get_channel_layer', return_value=layer)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.user = make_user('frameholder')
        self.post = Post.objects.create(author=self.user, text='a page with a tally')

    def test_a_write_with_no_transaction_open_still_sends(self):
        # A management command and a stream tick are the ordinary callers, and neither
        # holds a transaction: waiting for a commit that is never coming would be a
        # frame silently dropped rather than one delivered late.
        self.pulse.to_user(self.user.pk, 'balance', coins=5)
        self.assertEqual([item[0] for item in self.sent], [f'user.{self.user.pk}'])
        self.assertIn('"coins":5', self.sent[0][2])

    def test_a_frame_inside_a_transaction_waits_for_the_commit(self):
        with transaction.atomic():
            Post.objects.filter(pk=self.post.pk).update(comment_count=2)
            self.pulse.to_post(self.post.pk, 'comments', counts={'2': 2})
            self.assertEqual(self.sent, [], 'the frame left before the row it names did')
        self.assertEqual([item[0] for item in self.sent], [f'post.{self.post.pk}'])
        self.assertIn('"counts":{"2":2}', self.sent[0][2])

    def test_a_write_that_rolls_back_announces_nothing(self):
        # This is the failure the deferral exists for: the browser is told a number that
        # no reader can ever get, and the only thing that puts it right is a reload.
        with self.assertRaises(RuntimeError), transaction.atomic():
            Post.objects.filter(pk=self.post.pk).update(comment_count=7)
            self.pulse.to_post(self.post.pk, 'comments', counts={'7': 7})
            raise RuntimeError('the write failed after the nudge')
        self.assertEqual(self.sent, [])
        self.assertEqual(Post.objects.get(pk=self.post.pk).comment_count, 0)

    def test_a_layer_that_will_not_answer_costs_the_frame_not_the_write(self):
        # The nudge now rides the commit of the write, so a Redis that is down has to be
        # swallowed there. Raised at the door it would turn a comment that saved into a
        # 500; raised after it, it would roll back a row that is already in the table.
        with mock.patch.object(self.pulse, 'get_channel_layer',
                               side_effect=RuntimeError('redis gone')):
            with transaction.atomic():
                Post.objects.filter(pk=self.post.pk).update(like_count=4)
                self.pulse.to_post(self.post.pk, 'likes', likes=4)
        self.assertEqual(self.sent, [])
        self.assertEqual(Post.objects.get(pk=self.post.pk).like_count, 4)


class BrandedEmailTests(TestCase):
    def test_html_and_plain_text_include_brand_contact_and_footer(self):
        send_branded_email(
            'member@test.local', 'Welcome to Exposing', 'Welcome <script>',
            '<b>Your account is ready.</b>', details=[('Username', '@member')],
            cta_label='Open Exposing', cta_url='https://exposing.app/login',
            footnote='Keep this message.', logo_url='https://exposing.app/exposing-icon.png',
            support={'email': 'support@exposing.app', 'phone': '+977-9812345678',
                     'form': 'https://exposing.app/support'},
        )
        self.assertEqual(len(mail.outbox), 1)
        letter = mail.outbox[0]
        html = next(part.content for part in letter.alternatives if part.mimetype == 'text/html')
        self.assertIn('#E40104', html)
        self.assertIn('cid:exposing-logo', html)
        self.assertIn('https://exposing.app/login', html)
        self.assertIn('support@exposing.app', html)
        self.assertIn('+977-9812345678', html)
        self.assertIn('All rights reserved.', html)
        self.assertIn('&lt;script&gt;', html)
        self.assertIn('&lt;b&gt;Your account is ready.&lt;/b&gt;', html)
        self.assertNotIn('<script>', html)
        self.assertIn('Username: @member', letter.body)
        self.assertIn('Email: support@exposing.app', letter.body)
        self.assertEqual(letter.reply_to, ['support@exposing.app'])

    def test_unsafe_links_are_not_rendered(self):
        send_branded_email(
            'member@test.local', 'Notice', 'Notice', 'Read this.',
            cta_label='Unsafe button', cta_url='javascript:alert(1)',
            logo_url='//evil.test/logo.png',
            support={'email': 'not-an-email', 'phone': 'call me', 'form': 'data:text/html,bad'},
        )
        html = mail.outbox[0].alternatives[0].content
        self.assertNotIn('javascript:', html)
        self.assertNotIn('evil.test', html)
        self.assertNotIn('Unsafe button', html)
        self.assertNotIn('data:text/html', html)

    def test_safe_link_refuses_malformed_urls(self):
        for value in ('http://[', 'javascript:alert(1)', '//evil.test/path', 'data:text/html,bad'):
            with self.subTest(value=value):
                self.assertEqual(safe_link(value), '')
        self.assertEqual(safe_link('/wallet'), '/wallet')
        self.assertEqual(safe_link('https://exposing.app/wallet'), 'https://exposing.app/wallet')

    def test_a_broken_mail_queue_does_not_escape_the_event_helper(self):
        with mock.patch('apps.common.emails.send_off_request', side_effect=RuntimeError('broker down')):
            self.assertIsNone(queue_event_email('member@test.local', 'Notice', 'Notice', 'Body'))

    @override_settings(SITE_URL='https://exposing.app', EMAIL_LOGO_URL='http://[')
    def test_a_malformed_logo_setting_still_queues_the_message_without_it(self):
        with mock.patch('apps.common.emails.send_off_request') as dispatch, \
                mock.patch('apps.common.emails.support_context', return_value={}):
            queue_event_email(
                'member@test.local', 'Notice', 'Notice', 'Body',
                cta_label='Open Exposing', cta_path='/login',
            )
        args = dispatch.call_args.args
        self.assertEqual(args[-2], '')
        self.assertEqual(args[7], 'https://exposing.app/login')


class MailDeliveryTests(TestCase):
    """The rule these two tests exist to keep: a request never waits on a mail
    provider. A slow SMTP used to look exactly like a sign-up that never ended."""

    @override_settings(CELERY_TASK_ALWAYS_EAGER=False)
    def test_a_worker_gets_the_queue(self):
        task = mock.Mock()
        send_off_request(task, 'a@b.test', '123456', 'verify')
        task.delay.assert_called_once_with('a@b.test', '123456', 'verify')

    @override_settings(CELERY_TASK_ALWAYS_EAGER=True)
    def test_without_a_worker_the_send_leaves_the_request(self):
        task = mock.Mock()
        with mock.patch('apps.common.mail.threading.Thread') as thread:
            send_off_request(task, 'a@b.test', '123456', 'verify')
        thread.return_value.start.assert_called_once_with()
        task.delay.assert_not_called()


class ProviderBodyTests(TestCase):
    """The exact body the provider is posted.

    A letter whose attachment is read the wrong way dies on the mail thread with a
    Python error and never reaches an inbox, which is how every branded email on
    this platform went silent at once. The two shapes Django carries — a tuple and
    a MIME part — are both checked here because only one of them is a picture.
    """

    def test_an_inline_logo_carries_the_id_the_html_refers_to(self):
        from email.mime.image import MIMEImage

        from .email import payload

        logo = MIMEImage(b'\x89PNG\r\n\x1a\nprobe', 'png')
        logo.add_header('Content-ID', '<exposing-logo>')
        logo.add_header('Content-Disposition', 'inline', filename='exposing-logo.png')
        letter = EmailMultiAlternatives('Notice', 'text body', 'Exposing <no-reply@exposing.app>',
                                        ['to@test.local'])
        letter.attach_alternative('<img src="cid:exposing-logo">', 'text/html')
        letter.attach(logo)

        body = payload(letter)
        self.assertEqual(body['html'], '<img src="cid:exposing-logo">')
        part = body['attachments'][0]
        self.assertEqual(part['content_id'], 'exposing-logo')
        self.assertEqual(part['filename'], 'exposing-logo.png')
        self.assertEqual(part['content_type'], 'image/png')
        self.assertTrue(part['content'])

    def test_a_plain_tuple_attachment_keeps_its_own_name_and_type(self):
        from .email import payload

        letter = EmailMessage('Notice', 'text body', 'no-reply@exposing.app', ['to@test.local'],
                              attachments=[('proof.pdf', b'%PDF-1.4', 'application/pdf')])
        part = payload(letter)['attachments'][0]
        self.assertEqual(part['filename'], 'proof.pdf')
        self.assertEqual(part['content_type'], 'application/pdf')
        self.assertNotIn('content_id', part)
