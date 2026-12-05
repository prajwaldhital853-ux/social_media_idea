"""The bot check: what it refuses, what it waves through, and what it never does.

Nothing here talks to Cloudflare. The one thing worth reading is that a door is
refused *before* any credential work happens, which the account-level tests in
`apps/accounts/tests_turnstile.py` prove from the other side.
"""

import json
import urllib.error
from unittest import mock

from django.test import TestCase, override_settings

from apps.common import turnstile

SITE = '0x4AAAAAA-sample-site-key'
SECRET = '0x4AAAAAA-sample-secret-key'

# Both halves present. Turnstile is off on a box that has one without the other,
# because a widget nobody can pass is a closed door with a smile on it.
on = override_settings(TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET)
on_strict = override_settings(
    TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=SECRET, TURNSTILE_STRICT=True)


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


def passed():
    return cloudflare({'success': True, 'action': '', 'hostname': 'exposing.online'})


def refused(*codes):
    return cloudflare({'success': False, 'error-codes': list(codes)})


class Request:
    """Only as much of a request as the gate reads: a body and an address."""

    def __init__(self, data=None, ip='203.0.113.7'):
        self.data = data if data is not None else {}
        self.META = {'HTTP_X_FORWARDED_FOR': ip}


class OffTests(TestCase):
    def test_no_keys_means_no_question_asked(self):
        off = override_settings(TURNSTILE_SITE_KEY='', TURNSTILE_SECRET_KEY='')
        with off:
            self.assertEqual(turnstile.site_key(), '')
            self.assertFalse(turnstile.configured())
            self.assertFalse(turnstile.demanded())
            self.assertIsNone(turnstile.gate(Request()))

    def test_a_public_key_alone_is_not_a_switch(self):
        with override_settings(TURNSTILE_SITE_KEY=SITE, TURNSTILE_SECRET_KEY=''):
            self.assertEqual(turnstile.site_key(), '')
            self.assertIsNone(turnstile.gate(Request()))

    def test_the_site_key_reaches_the_clients_when_both_halves_are_there(self):
        with on:
            self.assertEqual(turnstile.site_key(), SITE)


class MissingTokenTests(TestCase):
    def test_lenient_mode_carries_on_without_asking_cloudflare(self):
        with on, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            self.assertIsNone(turnstile.gate(Request()))
        fetch.assert_not_called()

    def test_strict_mode_refuses_and_still_never_calls_cloudflare(self):
        with on_strict, mock.patch('apps.common.turnstile.urllib.request.urlopen') as fetch:
            reply = turnstile.gate(Request())
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(reply.data['detail'], turnstile.MISSING)
        fetch.assert_not_called()

    def test_an_empty_string_is_the_same_as_no_field(self):
        with on_strict:
            self.assertEqual(turnstile.verify('  ')[1], 'missing')


class RefusalTests(TestCase):
    def test_a_token_cloudflare_does_not_know_is_refused(self):
        with on, refused('invalid-input-response'):
            reply = turnstile.gate(Request({'cf_token': 'forged'}))
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(reply.data['detail'], turnstile.REFUSED)

    def test_a_spent_token_is_refused_even_when_lenient(self):
        """`timeout-or-duplicate` says the answer was real once. That is a robot
        reusing one solve across many guesses, which is worth refusing whoever
        the client is."""
        with on, refused('timeout-or-duplicate'):
            self.assertEqual(
                turnstile.gate(Request({'cf_token': 'used'})).status_code, 400)

    def test_a_good_token_opens_every_door(self):
        with on_strict, passed():
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'good'})))

    def test_the_refusal_says_nothing_about_the_account(self):
        """A login answer must not become a directory. The bot sentence is the
        whole body, so a guesser learns only that they have to solve something."""
        with on_strict:
            reply = turnstile.gate(Request({'email': 'someone@example.com'}))
        self.assertEqual(set(reply.data), {'detail'})


class OutageTests(TestCase):
    """A flood defence that takes the front door with it when it fails is worse
    than the flood, so every failure of the checker's own is a pass."""

    def test_unreachable_cloudflare_carries_the_request_through(self):
        boom = mock.patch(
            'apps.common.turnstile.urllib.request.urlopen',
            side_effect=urllib.error.URLError('no route to host'))
        with on_strict, boom:
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'maybe'})))

    def test_a_timeout_carries_it_through(self):
        boom = mock.patch(
            'apps.common.turnstile.urllib.request.urlopen',
            side_effect=TimeoutError())
        with on_strict, boom:
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'maybe'})))

    def test_cloudflare_admitting_its_own_failure_is_not_the_visitors_fault(self):
        with on_strict, refused('internal-error'):
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'real'})))

    def test_a_misconfigured_secret_does_not_lock_the_platform_out(self):
        with on_strict, refused('invalid-input-secret'):
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'real'})))

    def test_garbage_where_an_answer_should_be_is_treated_as_an_outage(self):
        with on_strict, cloudflare({'not': 'an answer'}):
            self.assertIsNone(turnstile.gate(Request({'cf_token': 'real'})))


class DemandTests(TestCase):
    def test_a_door_can_ask_for_the_answer_while_the_site_is_lenient(self):
        """The staff door ships with the console, so it never has to wonder whether
        the copy on a seat is old enough to lack a widget."""
        with on:
            self.assertFalse(turnstile.demanded())
            self.assertIsNone(turnstile.gate(Request()))
            self.assertEqual(
                turnstile.gate(Request(), demand=True).status_code, 400)
