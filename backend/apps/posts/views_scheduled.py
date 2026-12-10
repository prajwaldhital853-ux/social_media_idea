"""The doors a member walks through to promise a post to a later minute.

Everything here is a write, so everything here is asked the same questions the post door
asks: the blocked words, the closed switches, the size ceilings and the spam budget. That
matters more for a queue than for a post, because a queue holds a promise for weeks and
the whole reason the checks exist is to stop material the platform has ruled out from
reaching an audience. A person cannot park a banned sentence in a drawer by scheduling it
instead of posting it.

One deliberate difference: the post budget is spent at the door, not at publish time.
Scheduling is the act of posting, only later, so ten posts an hour means ten posts an
hour whether they go out now or on Tuesday. A person who cancels has spent their hour.
"""

from datetime import timedelta

from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.common.features import notice as feature_notice
from apps.common.pagination import KeysetPagination
from apps.common.rules import blocked_wording, desk, post_limits_gate, rate, write_gate

from .models import Post, ScheduledPost
from .scheduled import (KATHMANDU, MAX_DAYS, MIN_LEAD_MINUTES, ceiling, clean_media,
                        open_count, publish_now, wall_clock)

QUEUE_CLOSED = 'Only your own waiting posts are on this list.'


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def scheduled_door(request):
    """The queue's own address: read it, or add to it.

    One path answers both because Django takes the first pattern that matches a URL, and
    two routes written on the same path would leave the second method reading a 405.
    """
    if request.method == 'GET':
        return _shelf(request)
    return _create(request)


def _shelf(request):
    """One keyset page of this person's queue, newest promise first, and the numbers
    the composer needs to explain why its fourth button is grey.

    Paging rather than a slice: the waiting rows are three at a time, but everything that
    ever went out stays on this list, so a member who has scheduled for a season used to
    meet a wall at sixty cards with the older promises simply missing. The cursor walks
    `publish_at` because that is the order the shelf is read in, and a promise moving to a
    new minute cannot shift the row a following page starts from the way an offset would.
    """
    paginator = KeysetPagination(sort_field='publish_at')
    rows = paginator.paginate_queryset(
        ScheduledPost.objects.filter(author=request.user), request)
    page = paginator.get_paginated_response([_card(row) for row in rows])
    page.data.update({
        'open': open_count(request.user),
        'ceiling': ceiling(request.user),
        'min_lead_minutes': MIN_LEAD_MINUTES,
        'max_days': MAX_DAYS,
    })
    return page


def _create(request):
    """Take a promise: check it like a post, then hold it until its minute.

    Nothing is written on any refusal below, so a queue cannot be filled with material
    the console has ruled out, and an account in its first hours cannot bank a week of
    posts before its ceiling lifts.
    """
    refused = _gate(request)
    if refused:
        return refused
    draft, error = _draft(request)
    if error:
        return error

    limit = ceiling(request.user)
    if open_count(request.user) >= limit:
        return Response({
            'detail': f'You can have {limit} post{"s" if limit != 1 else ""} waiting at a time. '
                      'Publish one or cancel one, then schedule again.',
            'open': open_count(request.user), 'ceiling': limit,
        }, status=status.HTTP_409_CONFLICT)

    row = ScheduledPost.objects.create(author=request.user, **draft)
    return Response(_card(row), status=status.HTTP_201_CREATED)


@api_view(['PATCH', 'PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def scheduled_item(request, pk):
    """One waiting post: change it, or take the promise back."""
    row = ScheduledPost.objects.filter(pk=pk, author=request.user).first()
    if row is None:
        return Response({'detail': QUEUE_CLOSED}, status=status.HTTP_404_NOT_FOUND)
    if request.method == 'DELETE':
        return _cancel(row)
    return _edit(request, row)


def _edit(request, row):
    """Change what is waiting, or when it goes out.

    Only a row still sitting in the queue belongs to its author. Once the clock has taken
    it the answer is the post itself, and a row caught mid-publish is refused because
    editing it now would publish a different promise from the one being written.
    """
    if row.status == ScheduledPost.Status.SENDING:
        return Response({'detail': 'That post is going out right now.'}, status=status.HTTP_409_CONFLICT)
    if row.status != ScheduledPost.Status.QUEUED:
        return Response({
            'detail': 'That post has already left the queue. Edit the post itself instead.',
        }, status=status.HTTP_409_CONFLICT)

    refused = _gate(request, reschedule=True)
    if refused:
        return refused
    draft, error = _draft(request, row)
    if error:
        return error
    for field, value in draft.items():
        setattr(row, field, value)
    # A caption rewritten is a promise remade, so the waits it had accumulated before
    # someone edited it no longer describe it.
    row.holds = 0
    row.detail = ''
    row.save()
    return Response(_card(row))


def _cancel(row):
    """Take the promise back. The hour it spent of the post budget stays spent.

    The row goes rather than turning into a cancelled record: nothing on the shelf needs a
    list of things that no longer exist, and a table of dead rows only grows.
    """
    if row.status == ScheduledPost.Status.SENDING:
        return Response({'detail': 'That post is going out right now.'}, status=status.HTTP_409_CONFLICT)
    if row.status != ScheduledPost.Status.QUEUED:
        return Response({
            'detail': 'That post already went out. Delete the post itself to take it down.',
        }, status=status.HTTP_409_CONFLICT)
    row.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def scheduled_release(request, pk):
    """Publish it now, because the person changed their mind about the time.

    The same code the clock uses, run inside the request, so the button either answers with
    the post or with the reason it did not go out. A failure here is not the last word: the
    row keeps its place and the sweep tries again at its time.
    """
    row = ScheduledPost.objects.filter(pk=pk, author=request.user).first()
    if row is None:
        return Response({'detail': QUEUE_CLOSED}, status=status.HTTP_404_NOT_FOUND)
    if row.status != ScheduledPost.Status.QUEUED:
        return Response({
            'detail': 'That post is already published or on its way out.',
        }, status=status.HTTP_409_CONFLICT)
    post = publish_now(row)
    row.refresh_from_db()
    if post is None and row.status == ScheduledPost.Status.QUEUED:
        return Response({
            'detail': row.detail or 'That post could not be published just now. It stays in your queue.',
        }, status=status.HTTP_409_CONFLICT)
    return Response(_card(row))


def _gate(request, reschedule=False):
    """Every rule a post is judged by, asked on the way into the queue.

    `reschedule` skips the spam budget: the post was already paid for out of the hour when
    it was queued, and letting a person edit their own waiting row without charging them a
    second post would be the difference between a queue and a punishment.
    """
    refused = blocked_wording(request, 'post')
    if refused:
        return refused
    media = clean_media(request.data.get('media') if isinstance(request.data, dict) else [])
    if any(item['kind'] == 'video' for item in media):
        refused = feature_notice('video')
        if refused:
            return refused
    refused = post_limits_gate(request)
    if refused:
        return refused
    if reschedule:
        return None
    refused = write_gate(request, 'post')
    if refused:
        return refused
    # And the queue's own ceiling, counted apart from the posts themselves: three rows is
    # what the composer promises, and a scripted seat should not be able to fill the table
    # with a hundred thousand promises and make every sweep pass read them all.
    values = desk()
    rate(f'schedule-hour:{request.user.pk}', 'spam_schedule_per_hour', 3600, 10, values)
    rate(f'schedule-day:{request.user.pk}', 'spam_schedule_per_day', 86400, 30, values)
    return None


def _draft(request, row=None):
    """The fields a queue row is built from, or the sentence that says why they are not.

    A partial edit keeps whatever the row already holds, so the app can send just a new
    time without rewriting the caption along with it.
    """
    data = request.data if isinstance(request.data, dict) else {}
    draft = {}

    if 'text' in data or row is None:
        text = str(data.get('text') or '').strip()
    else:
        text = row.text
    draft['text'] = text
    if 'audience' in data:
        audience = str(data.get('audience') or Post.Audience.PUBLIC)
        if audience not in dict(Post.Audience.choices):
            return None, Response({'detail': 'Choose who can see the post.'}, status=400)
        draft['audience'] = audience
    elif row is not None:
        draft['audience'] = row.audience
    else:
        draft['audience'] = Post.Audience.PUBLIC

    for field, size in (('mood', 80), ('place', 120), ('category', 80)):
        if field in data:
            draft[field] = str(data.get(field) or '')[:size]
        elif row is not None:
            draft[field] = getattr(row, field)
        else:
            draft[field] = ''

    if 'media' in data or row is None:
        draft['media'] = clean_media(data.get('media'))
    else:
        draft['media'] = row.media or []

    if not text and not draft['media']:
        return None, Response({
            'detail': 'Write something or attach a picture before you schedule it.',
        }, status=400)

    when, error = _when(data.get('publish_at'))
    if error:
        return None, error
    draft['publish_at'] = when
    return draft, None


def _when(raw):
    """One absolute moment, at least a quarter of an hour away and under a season out.

    The client sends the ISO string its own clock produced, offset and all, so a person in
    Doha and a person in Kathmandu queue the same wall time they were looking at. A naive
    string is read as the server's own clock, which is what a hand-written request gets.
    """
    if not raw:
        return None, Response({
            'detail': 'Choose the date and time the post should go out.',
        }, status=400)
    from django.utils.dateparse import parse_datetime

    value = raw if isinstance(raw, str) else str(raw)
    try:
        when = parse_datetime(value.replace('Z', '+00:00'))
    except (TypeError, ValueError):
        when = None
    if when is None:
        return None, Response({'detail': 'That is not a time I can read.'}, status=400)
    if timezone.is_naive(when):
        # A time with no offset is read as a Kathmandu wall clock, because that is the
        # calendar the composer's picker is built on.
        when = timezone.make_aware(when, KATHMANDU)

    now = timezone.now()
    soonest = now + timedelta(minutes=MIN_LEAD_MINUTES)
    if when < soonest:
        return None, Response({
            'detail': f'A scheduled post needs at least {MIN_LEAD_MINUTES} minutes. '
                      f'Pick a time after {wall_clock(soonest)} Nepal time.',
            'soonest': soonest.isoformat(),
        }, status=400)
    furthest = now + timedelta(days=MAX_DAYS)
    if when > furthest:
        return None, Response({
            'detail': f'A post can be scheduled up to {MAX_DAYS} days ahead. '
                      f'Pick a time before {wall_clock(furthest)} Nepal time.',
        }, status=400)
    return when, None


def _card(row):
    return {
        'id': row.pk,
        'text': row.text,
        'audience': row.audience,
        'mood': row.mood,
        'place': row.place,
        'category': row.category,
        'media': row.media or [],
        'publish_at': row.publish_at.isoformat(),
        'status': row.status,
        'detail': row.detail,
        'holds': row.holds,
        'post': row.post_id,
        'created_at': row.created_at.isoformat(),
    }
