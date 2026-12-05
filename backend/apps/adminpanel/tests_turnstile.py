"""The bot check at the staff door.

This door asks for the answer even when the member doors only check one that arrives:
the console is deployed beside this API, so a seat cannot be holding a copy too old to
have the widget on it. What must not change is that a refusal happens before the
password is read, since a staff mailbox is the interesting one to guess at.
"""

import json
import urllib.error
from unittest import mock

from django.core import mail as outbox
from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from apps.accounts.tests import fresh_ip
from apps.common.testutils import make_user

from .tokens import ADMIN_COOKIE, SETUP_COOKIE

SITE = '0x4AAAAAA-sample-site-key'
SECRET = '0x4AAAAAA-sample-secret-key'

LENIENT = override_settings(TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET)
STRICT = override_settings(
    TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET, TURNSTILE_STRICT=True)
OFF = override_settings(TURNSTILE_SITE_KEY='', TURNSTILE_SECRET_KEY='')

PASSWORD = 'Test-Pass-9271'
LOGIN_URL = '/api/admin/session/login/'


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


class StaffDoorTests(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = make_user('owner', password=PASSWORD, is_staff=True, is_superuser=True)

    def jar(self):
        client = APIClient()
        client.credentials(HTTP_X_FORWARDED_FOR=fresh_ip())
        return client

    def attempt(self, email='owner@test.local', password=PASSWORD, **body):
        return self.jar().post(
            LOGIN_URL, {'email': email, 'password': password, **body}, format='json')

    def test_it_demands_the_answer_even_while_the_member_doors_are_lenient(self):
        with LENIENT, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            reply = self.attempt()
        self.assertEqual(reply.status_code, 400)
        self.assertNotIn(SETUP_COOKIE, reply.cookies)
        self.assertNotIn(ADMIN_COOKIE, reply.cookies)
        # No token to ask about, so the refusal costs no round trip to Cloudflare.
        fetch.assert_not_called()

    def test_a_refused_check_never_reaches_the_password(self):
        with LENIENT, cloudflare({'success': False, 'error-codes': ['invalid-input-response']}):
            reply = self.attempt(cf_token='forged')
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(len(outbox.outbox), 0)
        self.assertNotIn(SETUP_COOKIE, reply.cookies)

    def test_a_solved_check_reaches_the_enrolment_step(self):
        with LENIENT, cloudflare({'success': True}):
            reply = self.attempt(cf_token='solved')
        self.assertEqual(reply.status_code, 202)
        self.assertEqual(reply.data['code'], 'two_factor_enrolment')

    def test_the_refusal_never_says_whether_the_address_is_staff(self):
        """The bot sentence is the same for a seat that exists and one that does not,
        so a guesser cannot use this door to find staff mailboxes."""
        with LENIENT:
            seat = self.attempt()
            ghost = self.attempt(email='nobody@example.com')
        self.assertEqual(seat.status_code, ghost.status_code)
        self.assertEqual(seat.data['detail'], ghost.data['detail'])

    def test_an_unreachable_checker_does_not_lock_staff_out(self):
        boom = mock.patch(
            'apps.common.turnstile.urllib.request.urlopen',
            side_effect=urllib.error.URLError('down'))
        with LENIENT, boom:
            self.assertEqual(self.attempt(cf_token='solved').status_code, 202)

    def test_no_keys_leaves_the_door_exactly_as_it_was(self):
        with OFF, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            self.assertEqual(self.attempt().status_code, 202)
        fetch.assert_not_called()
