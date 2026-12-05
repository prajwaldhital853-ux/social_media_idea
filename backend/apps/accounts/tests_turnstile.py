"""The bot check at the member doors: it is asked before the password is read.

The whole value of standing in front of `/api/auth/login/` is the work that does not
happen: no hash, no failed attempt written against the account, no alert letter to the
owner, no ban tripped. Each test here reads that absence as much as the status code.
"""

import json
import urllib.error
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.common import turnstile
from apps.common.testutils import make_user

from .models import EmailOTP
from .tests import fresh_ip, signup_payload

SITE = '0x4AAAAAA-sample-site-key'
SECRET = '0x4AAAAAA-sample-secret-key'

LENIENT = override_settings(TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET)
STRICT = override_settings(
    TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET, TURNSTILE_STRICT=True)
OFF = override_settings(TURNSTILE_SITE_KEY='', TURNSTILE_SECRET_KEY='')

PASSWORD = 'Test-Pass-9271'


class _Reply:
    def __init__(self, payload):
        self._body = json.dumps(payload).encode('utf-8')

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def cloudflare(payload):
    return mock.patch(
        'apps.common.turnstile.urllib.request.urlopen', return_value=_Reply(payload))


def solved():
    return cloudflare({'success': True})


def refused(*codes):
    return cloudflare({'success': False, 'error-codes': list(codes) or ['invalid-input-response']})


class LoginDoorTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.credentials(HTTP_X_FORWARDED_FOR=fresh_ip())
        self.user = make_user('target', password=PASSWORD)

    def attempt(self, password='not-the-password', **body):
        return self.client.post(
            '/api/auth/login/',
            {'email': self.user.email, 'password': password, 'device_id': 'dev-qa', **body},
            format='json')

    def test_a_refused_check_never_touches_the_password(self):
        with STRICT:
            reply = self.attempt()
        self.assertEqual(reply.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.failed_attempts, 0)
        self.assertEqual(len(mail.outbox), 0)

    def test_the_refusal_gives_away_nothing_about_the_account(self):
        with STRICT:
            stranger = self.client.post(
                '/api/auth/login/',
                {'email': 'nobody@example.com', 'password': 'x'}, format='json')
            member = self.attempt()
        self.assertEqual(stranger.status_code, member.status_code)
        self.assertEqual(stranger.data['detail'], member.data['detail'])

    def test_a_solved_check_reaches_the_normal_wrong_password_answer(self):
        with STRICT, solved():
            reply = self.attempt(cf_token='solved')
        self.assertEqual(reply.status_code, 401)
        self.user.refresh_from_db()
        self.assertEqual(self.user.failed_attempts, 1)

    def test_a_solved_check_still_opens_the_door(self):
        with STRICT, solved():
            reply = self.attempt(password=PASSWORD, cf_token='solved')
        # 202 is the device-confirmation step; either way the password was read.
        self.assertIn(reply.status_code, (200, 202))

    def test_lenient_mode_carries_on_exactly_as_before(self):
        """An installed phone app has no widget yet. Until the site starts demanding
        the answer, its sign-ins must be indistinguishable from today's."""
        with LENIENT, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            reply = self.attempt()
        self.assertEqual(reply.status_code, 401)
        fetch.assert_not_called()

    def test_a_spent_token_is_refused_even_in_lenient_mode(self):
        """One solve buys one attempt. `timeout-or-duplicate` means the answer was
        real once, which is a script reusing one solve across the rest of its list,
        and that is worth refusing whoever the client is."""
        with LENIENT, refused('timeout-or-duplicate'):
            reply = self.attempt(cf_token='used-once-already')
        self.assertEqual(reply.status_code, 400)
        self.user.refresh_from_db()
        self.assertEqual(self.user.failed_attempts, 0)

    def test_an_unreachable_checker_does_not_close_the_door(self):
        boom = mock.patch(
            'apps.common.turnstile.urllib.request.urlopen',
            side_effect=urllib.error.URLError('down'))
        with STRICT, boom:
            self.assertIn(
                self.attempt(password=PASSWORD, cf_token='maybe').status_code, (200, 202))

    def test_no_keys_means_the_field_is_not_even_read(self):
        with OFF, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            self.assertEqual(self.attempt().status_code, 401)
        fetch.assert_not_called()


class SignupDoorTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.credentials(HTTP_X_FORWARDED_FOR=fresh_ip())

    def test_a_refused_check_creates_no_account_and_sends_no_letter(self):
        with STRICT:
            reply = self.client.post(
                '/api/auth/signup/', signup_payload('robot'), format='json')
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(reply.data['detail'], turnstile.MISSING)
        self.assertEqual(len(mail.outbox), 0)

    def test_a_solved_check_carries_on_past_the_door(self):
        """The answer is no longer the thing being tested here, so either a real
        account was made or the form found something wrong with the details. What it
        must not be is the bot sentence."""
        with STRICT, solved():
            reply = self.client.post(
                '/api/auth/signup/',
                signup_payload('human', email='human@test.local', cf_token='solved'),
                format='json')
        self.assertNotEqual(reply.data.get('detail'), turnstile.MISSING)
        self.assertNotEqual(reply.data.get('detail'), turnstile.REFUSED)


class ResetDoorTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.credentials(HTTP_X_FORWARDED_FOR=fresh_ip())
        self.user = make_user('forgetful', password=PASSWORD)

    def test_a_refused_check_sends_no_code(self):
        with STRICT:
            reply = self.client.post(
                '/api/auth/reset/', {'email': self.user.email}, format='json')
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(reply.data['detail'], turnstile.MISSING)
        self.assertFalse(EmailOTP.objects.filter(user=self.user).exists())
        self.assertEqual(len(mail.outbox), 0)

    def test_a_solved_check_puts_a_code_on_its_way(self):
        """The letter itself is queued on commit, which a TestCase never runs, so the
        row is what proves the door let the request through."""
        with STRICT, solved():
            reply = self.client.post(
                '/api/auth/reset/',
                {'email': self.user.email, 'cf_token': 'solved'}, format='json')
        self.assertEqual(reply.status_code, 200)
        self.assertTrue(EmailOTP.objects.filter(user=self.user, purpose='reset').exists())


class MetaTests(TestCase):
    def test_the_public_half_reaches_the_clients(self):
        with STRICT:
            reply = self.client.get('/api/meta/')
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.data['turnstileSiteKey'], SITE)
        self.assertTrue(reply.data['turnstileRequired'])

    def test_the_secret_never_leaves_the_server(self):
        with STRICT:
            body = self.client.get('/api/meta/').content.decode('utf-8')
        self.assertNotIn(SECRET, body)

    def test_a_client_is_told_when_it_can_skip_the_trip(self):
        with LENIENT:
            reply = self.client.get('/api/meta/')
        self.assertEqual(reply.data['turnstileSiteKey'], SITE)
        self.assertFalse(reply.data['turnstileRequired'])

    def test_no_keys_publishes_an_empty_site_key(self):
        with OFF:
            reply = self.client.get('/api/meta/')
        self.assertEqual(reply.data['turnstileSiteKey'], '')
        self.assertFalse(reply.data['turnstileRequired'])
