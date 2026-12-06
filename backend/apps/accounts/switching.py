"""The account switcher: the seats this one browser is allowed to stand up again.

Nothing here is a new kind of credential. A row says "this browser holds a live
session for this account", and switching spends that session the same way the
refresh door does: it retires the row it consumed and hands out a new one. So
every door that already ends a seat - signing out, an admin lock, a password
reset, an expiry - ends the switch with it, and a roster cannot outlive the seat
it was built from. The browser is named by an HttpOnly cookie scoped to these
two paths, which a page on another origin can neither read nor attach.
"""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from apps.common.ratelimit import client_ip, enforce

from .auth import _holds_a_seat, decode_token, set_auth_cookies
from .models import RefreshSession, SavedAccount
from . import safety

COOKIE = 'exposing_roster'
# Scoped to the auth doors rather than to `saved` alone, because the key has to
# arrive on the request that *writes* the roster: a cookie filed under
# `/api/auth/saved` is never sent to `/api/auth/login/`, so every sign-in minted
# a fresh roster and the list could never hold a second account. It stays
# HttpOnly, Lax, secure and off every other path on the site.
#
# The name is new along with the path on purpose. A browser that already holds a
# roster cookie under the old path would otherwise send two cookies with the
# same name, and which one the server reads is a detail nobody can see from here.
PATH = '/api/auth'
LIMIT = 3
# The cookie and the seat are the same length on purpose: the roster outliving the
# session it points at would be a promise the server cannot keep.
TTL = timedelta(days=400)
# A browser nobody opens for a season is not the browser they left signed in.
IDLE = timedelta(days=90)


def _hash(key):
    return hashlib.sha256(key.encode()).hexdigest()


def _key_of(request):
    """The id this browser's roster is filed under, or '' when it has none."""
    key = request.COOKIES.get(COOKIE) or ''
    return key if len(key) == 43 else ''


def _set_cookie(response, key):
    response.set_cookie(
        COOKIE, key, max_age=int(TTL.total_seconds()),
        httponly=True, samesite='Lax', path=PATH, secure=not settings.DEBUG,
    )
    return response


def _current_id(request):
    """Who is sitting in the seat right now, or None.

    Read straight off the access cookie rather than through the authenticator: an
    access token that has gone quiet for 15 minutes must not turn the roster into
    a 401, and this door is allowed to answer while nobody is signed in.
    """
    token = request.COOKIES.get('exposing_access')
    if not token:
        return None
    try:
        payload = decode_token(token, 'access')
        return int(payload['sub'])
    except Exception:
        return None


def _switchable(user):
    """A member this browser may be handed back to.

    A staff seat is refused because the console and the member site must never
    share one browser: the seat reads as anonymous on the member surface, so a
    switch into it would land on an empty page that still holds a console cookie.
    """
    return bool(user) and user.is_active and not user.seeded and not _holds_a_seat(user)


def _live_session(row):
    return RefreshSession.objects.filter(
        user_id=row.user_id, device_id=row.device_id,
        revoked_at__isnull=True, expires_at__gt=timezone.now(),
    ).order_by('-created_at').first()


def _rows(key_hash):
    """Every roster entry this browser may use, and the stale ones it may not.

    A row whose seat died is deleted rather than hidden: it is the record of a
    sign-in that no longer exists, and leaving it here would make the switcher
    quietly re-offer an account the person already signed out of.
    """
    keep, gone = [], []
    for row in SavedAccount.objects.filter(key_hash=key_hash).select_related('user', 'user__profile'):
        if not _switchable(row.user) or row.last_used_at < timezone.now() - IDLE or _live_session(row) is None:
            gone.append(row)
            continue
        keep.append(row)
    SavedAccount.objects.filter(pk__in=[r.pk for r in gone]).delete()
    return keep[:LIMIT]


def remember(request, response, user, device_id=''):
    """File this account under this browser's roster, and hand the browser the key.

    The cap refuses the fourth account instead of evicting one: silently dropping
    a seat nobody asked to lose is worse than telling them the list is full.
    """
    if not _switchable(user):
        return response
    key = _key_of(request) or secrets.token_urlsafe(32)
    _file(key, user, device_id)
    return _set_cookie(response, key)


def touch(request, user, device_id=''):
    """Re-file an account on a roster this browser already carries."""
    key = _key_of(request)
    if key and _switchable(user):
        _file(key, user, device_id)


def keeps(request, user):
    """Whether a sign-out leaves this account on the switcher instead of ending it.

    Signing out of one profile on a browser that carries several is how somebody
    makes room for the next one, so the row stays and the seat under it stays
    live. Nothing here is looser than it looks: only this browser holds the key,
    the row is removable from the menu, and every door that truly ends a seat, a
    password reset or an admin lock, revokes it - and a roster entry is only ever
    a pointer at a live session, so it goes with it.
    """
    return bool(_key_of(request)) and _switchable(user)


def _file(key, user, device_id):
    key_hash = _hash(key)
    # Counted from the live rows, not the table: three seats that died in the
    # background must not fill the list and refuse the account being filed now.
    live = _rows(key_hash)
    existing = next((row for row in live if row.user_id == user.pk), None)
    if existing is None:
        # A row that names no device can never be switched to: `_live_session`
        # matches the seat by device, so filing it would offer a shortcut that
        # always fails. The key still goes out, so the next visit can file it.
        if device_id and len(live) < LIMIT:
            try:
                SavedAccount.objects.create(user=user, key_hash=key_hash, device_id=device_id[:80])
            except Exception:
                # A second tab signing in at the same instant hits the unique pair.
                # Whoever lost the race already has the row, which is the outcome.
                pass
    else:
        existing.device_id = (device_id or existing.device_id or '')[:80]
        existing.save()


def forget(request, user):
    """Drop one account from the roster this browser holds.

    Sign-out calls it for a browser with no switcher on it: the seat ends, so the
    shortcut back into it ends with it.
    """
    key = _key_of(request)
    if not key or user is None:
        return
    SavedAccount.objects.filter(key_hash=_hash(key), user=user).delete()


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def saved_list(request):
    """Who may be switched to, and nothing else. Names, not addresses."""
    enforce(f'saved-list:{client_ip(request)}', 60, 60)
    key = _key_of(request)
    rows = _rows(_hash(key)) if key else []
    current = _current_id(request)
    body = []
    for row in rows:
        profile = getattr(row.user, 'profile', None)
        body.append({
            'id': row.pk,
            'username': row.user.username,
            'name': (profile.display_name if profile else '') or row.user.username,
            'avatar': profile.avatar_url if profile else '',
            'is_current': row.user_id == current,
        })
    resp = Response({'accounts': body, 'limit': LIMIT})
    resp['Cache-Control'] = 'no-store'
    return resp


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
def switch_account(request, pk):
    key = _key_of(request)
    if not key:
        return Response({'detail': 'No saved accounts are kept on this browser.'}, status=404)
    enforce(f'saved-switch:{client_ip(request)}', 12, 60)
    enforce(f'saved-switch-roster:{_hash(key)[:16]}', 8, 60)
    row = SavedAccount.objects.filter(pk=pk, key_hash=_hash(key)).select_related('user').first()
    missing = Response({'detail': 'That saved account is no longer here.'}, status=404)
    if row is None:
        return missing
    user = row.user
    if not _switchable(user):
        row.delete()
        return missing
    if user.is_locked or user.is_suspended:
        return Response({'detail': 'This account is closed right now. Sign in with your password.'}, status=403)
    # The lockout door, like every other way in: a switcher must not be the gap a
    # banned address or browser walks through because it never asks for a password.
    banned = safety.blocking(request, user.email)
    if banned is not None:
        return safety.refuse(banned)
    session = _live_session(row)
    if session is None:
        row.delete()
        return Response({'detail': 'That seat has ended. Sign in again to save this account.'}, status=410)
    # Spend it. One switch means one fresh session, so a replayed request finds a
    # retired row instead of minting a second copy of the same seat.
    session.revoked_at = timezone.now()
    session.save(update_fields=['revoked_at'])
    row.save()
    device_id = session.device_id or row.device_id
    resp = Response({'user': {'id': user.pk, 'username': user.username, 'email': user.email}})
    user.last_ip = client_ip(request)[:60]
    if device_id:
        user.last_device = device_id[:80]
    user.save(update_fields=['last_ip', 'last_device'])
    # `request` is what puts the new seat in the body as well as the jar. A phone reads
    # its own storage rather than the jar, so without it the switch moves the browser and
    # leaves the app holding the seat it just spent: the next refresh hands the old
    # account back, and the old account's clips are the ones still on the air.
    return _set_cookie(set_auth_cookies(resp, user, device_id, request=request), key)


@api_view(['DELETE'])
@authentication_classes([])
@permission_classes([AllowAny])
def remove_saved(request, pk):
    key = _key_of(request)
    enforce(f'saved-forget:{client_ip(request)}', 20, 60)
    if key:
        rows = list(SavedAccount.objects.filter(pk=pk, key_hash=_hash(key)))
        for row in rows:
            # Removing an account from the switcher is the honest way to end it:
            # the seat it was filed from goes with the row, so the next visit to
            # that profile costs a password. A sign-out alone no longer does this.
            RefreshSession.objects.filter(
                user_id=row.user_id, device_id=row.device_id, revoked_at__isnull=True,
            ).update(revoked_at=timezone.now())
        SavedAccount.objects.filter(pk__in=[row.pk for row in rows]).delete()
    # The answer is the same whether the row was theirs, somebody else's or never
    # existed, so the door cannot be used to probe which accounts a browser holds.
    return Response(status=204)
