from django.core.cache import cache
from django.db.models import Exists, F, OuterRef, Q
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticatedOrReadOnly, SAFE_METHODS
from rest_framework.response import Response

from apps.common.errors import throttle_text
from apps.common.features import notice as feature_notice
from apps.common.pagination import KeysetPagination
from apps.common.rules import blocked_wording, post_limits_gate, rate, room, seat, write_gate
from apps.follows.models import Block, Follow
from apps.promotions.services import hold_on_target, mark_promoted, plan, place, promo_card, serving

from .models import Post, PostMedia, SharedPost
from .serializers import PostSerializer

# How far a signed-out reader may walk the feed, and how long a stranger's first
# page is served without touching the database again. The spam desk owns both
# numbers (`spam_guest_feed_rows`, `spam_guest_feed_cache_seconds`); these remain
# only for a request that arrives while the desk cannot be read.
ANON_FEED_ROWS = 30
FEED_CACHE_SECONDS = 15

# What the delete door says when a campaign still owns the row. The same sentence
# sits in the app's own wording table, so a change has to be made in both.
PROMO_HOLD = ('This post is under a promotion, or its promotion request is still waiting for '
              'approval. End the promotion first, then delete the post.')

# And what the edit door says. A payer had one picture and one sentence approved by a
# moderator, and the reach they bought is spent on that promise; swapping either while
# the run is open puts unreviewed material in front of the audience that was approved
# for something else. The campaign ends, the row is the author's again.
PROMO_EDIT_HOLD = ('This post is under a promotion, or its promotion request is still waiting '
                   'for approval. Editing it would change what people are being shown without a '
                   'fresh review. End the promotion first, then edit the post.')


def _carries_video(request):
    """Whether this write asks to attach a moving picture.

    The composer already hides the reel choice when the desk closes video, and the
    upload endpoint refuses the file itself. This is the third look, at the post, so a
    clip that reached storage before the switch cannot be posted after it.
    """
    data = request.data if isinstance(request.data, dict) else {}
    media = data.get('media') if isinstance(data.get('media'), list) else []
    return any(isinstance(row, dict) and row.get('kind') == 'video' for row in media)


def guest_feed_rows():
    """How far a stranger may walk the feed, from the desk. Zero walks it all."""
    try:
        from apps.adminpanel import settings_store
        cap = int(settings_store.values().get('spam_guest_feed_rows', 0))
    except Exception:  # noqa: BLE001 - the door answers for itself before the console
        return ANON_FEED_ROWS
    return cap or None


def guest_feed_seconds():
    """How long a stranger's first page is reused, from the desk. Zero is fresh."""
    try:
        from apps.adminpanel import settings_store
        return int(settings_store.values().get('spam_guest_feed_cache_seconds', 0))
    except Exception:  # noqa: BLE001 - the door answers for itself before the console
        return FEED_CACHE_SECONDS


class IsAuthorOrReadOnly(BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.method in SAFE_METHODS or obj.author_id == request.user.id


SUSPENDED_HOLD = (
    'That post is suspended. It stays on your profile as a reminder and cannot be changed.'
)


def suspended_hold(post):
    """A row the console took down answers its author, and answers them read-only.

    Until now invisibility was the rule: nothing could touch a row nobody could find.
    The author can find theirs, so every write door has to say it out loud instead.
    """
    if post.status == Post.Status.LIVE:
        return None
    return Response({'detail': SUSPENDED_HOLD}, status=status.HTTP_403_FORBIDDEN)


def visible_posts(user, own_taken_down=False):
    """Which posts this reader is allowed to read.

    `own_taken_down` widens the reading and nothing else, for exactly one person: the
    author of a row the console took down. A suspended post leaves the feed, the search,
    the reels shelf, every thread and every stranger's page, and stays where the writer
    can read the sentence standing over it. No send, tally or paid door passes the flag,
    so nothing can be liked, answered, saved, shared, promoted or changed through it.
    """
    qs = Post.objects.select_related('author__profile').prefetch_related('media')
    if own_taken_down and user.is_authenticated:
        qs = qs.filter(Q(status=Post.Status.LIVE) | Q(author=user))
    else:
        qs = qs.filter(status=Post.Status.LIVE)
    # A block closes the door on both sides: you do not see what you blocked, and
    # you do not see what blocked you.
    if user.is_authenticated:
        qs = qs.exclude(
            Q(author_id__in=Block.objects.filter(blocker=user).values('blocked_id'))
            | Q(author_id__in=Block.objects.filter(blocked=user).values('blocker_id'))
        )
    # A private account is private whatever the author picked as the audience:
    # only approved followers get its posts, and a pending request gets nothing.
    visible = Q(audience=Post.Audience.PUBLIC) & ~Q(author__profile__is_private=True)
    if user.is_authenticated:
        visible |= Q(author=user)
        # A follower test as a subquery rather than as a join on author__followers:
        # the join is what forced every feed query into a DISTINCT over the whole
        # row, and "does the viewer follow this author" is one boolean either way.
        visible |= Exists(
            Follow.objects.filter(followee=OuterRef('author'), follower=user, status=Follow.Status.ACCEPTED)
        )
    return qs.filter(visible)


class PostViewSet(viewsets.ModelViewSet):
    serializer_class = PostSerializer
    permission_classes = [IsAuthenticatedOrReadOnly, IsAuthorOrReadOnly]

    def get_queryset(self):
        qs = visible_posts(self.request.user, own_taken_down=self._own_shelf())
        author = self.request.query_params.get('author')
        if author:
            qs = qs.filter(author__username=author)
        query = (self.request.query_params.get('q') or '').strip()
        if query:
            qs = qs.filter(Q(text__icontains=query) | Q(category__iexact=query.lstrip('#')))
        # The reels shelf is a stream of its own: posts that carry moving pictures.
        # Exists, not media__kind: one clip per post would otherwise be one row
        # per clip and a DISTINCT to tidy it back up.
        media = self.request.query_params.get('media')
        if media in ('video', 'image'):
            qs = qs.filter(Exists(PostMedia.objects.filter(post=OuterRef('pk'), kind=media)))
        return qs

    def list(self, request, *args, **kwargs):
        """A stranger's first page is the one answer every anonymous client asks for.

        It is cached for a few seconds keyed on the exact query, so a thousand
        visitors opening the app in the same quarter minute read one database
        query instead of a thousand. Only page one, and only without a search
        term: search terms and cursors are attacker-chosen text, and each unique
        one would plant a cache entry of its own.
        """
        if request.user.is_authenticated or request.query_params.get('cursor') or request.query_params.get('q'):
            return self.labeled(super().list(request, *args, **kwargs))
        key = f'feed-anon:{request.get_full_path()}'
        cached = cache.get(key)
        if cached is not None:
            return Response(cached)
        response = self.labeled(super().list(request, *args, **kwargs))
        seconds = guest_feed_seconds()
        if seconds:
            cache.set(key, response.data, seconds)
        return response

    def labeled(self, response):
        """Every shelf wears the label, not just the one the algorithm was paid for.

        The cached anonymous page is labelled before it is stored, so a stranger who
        arrives a minute later reads the same disclosure as the first one did. A member's
        page is labelled for the member: a campaign bought for Pokhara wears the paid
        line for the people in Pokhara and reads as an ordinary post elsewhere.
        """
        mark_promoted(response.data.get('results') or [], user=self.request.user)
        return response

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        mark_promoted([response.data], user=request.user)
        return response

    def _own_shelf(self):
        """Whether this read asks for one person's own rows rather than the public eye.

        Two doors ask: the profile shelf, which names exactly one author and is the
        place the reminder is supposed to sit, and one row opened by link. A search, a
        media shelf or the feed never widens, so a taken-down row cannot be reached by
        hunting for it, and a stranger is never handed a row `Q(author=user)` already
        excluded. The write doors widen for the same reason as the link: not to let the
        change through, but so the author hears the sentence about the suspension
        instead of a load error. Ownership is still settled by the permission class,
        and a stranger's view of this queryset holds only live rows.
        """
        user = self.request.user
        if not user.is_authenticated:
            return False
        if self.action in ('retrieve', 'update', 'partial_update', 'destroy'):
            return True
        if self.action != 'list':
            return False
        params = self.request.query_params
        author = (params.get('author') or '').strip().lower()
        return bool(author) and author == (user.username or '').lower() and not (
            params.get('q') or params.get('media'))

    def create(self, request, *args, **kwargs):
        """Blocked wording, the desk's ceilings and blocked links are all answered here.

        Nothing is written on any of them, so a post the console has ruled out never
        reaches the feed to be hunted through it afterwards.
        """
        refused = blocked_wording(request, 'post')
        if refused:
            return refused
        if _carries_video(request):
            # Only a new reel is stopped. An edit to one that already exists is not the
            # feature being used, and refusing the caption fix would be a person's own
            # published work held hostage to a switch.
            refused = feature_notice('video')
            if refused:
                return refused
        refused = write_gate(request, 'post')
        if refused:
            return refused
        refused = post_limits_gate(request)
        if refused:
            return refused
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        """So is an edit that puts the wording back in after the fact, or one that
        re-commits more attachments than the limits desk allows. Neither one runs on a
        row the console took down: the author reads it, and reads it as it stands."""
        post = self.get_object()
        locked = suspended_hold(post)
        if locked:
            return locked
        if hold_on_target(post.pk):
            return Response({'detail': PROMO_EDIT_HOLD}, status=status.HTTP_409_CONFLICT)
        refused = blocked_wording(request, 'post')
        if refused:
            return refused
        refused = post_limits_gate(request)
        if refused:
            return refused
        return super().update(request, *args, **kwargs)

    def perform_create(self, serializer):
        instance = serializer.save(author=self.request.user)
        if instance.status == Post.Status.LIVE:
            # The room learns a post exists — an id, a video flag and a handle,
            # nothing a stranger could read before the visibility rules let them.
            try:
                from apps.common import pulse
                video = instance.media.filter(kind='video').exists()
                pulse.to_site('post_new', id=str(instance.pk), author=instance.author.username, video=video)
                pulse.to_staff('post_new', id=str(instance.pk), author=instance.author.username, video=video)
            except Exception:  # noqa: BLE001 - the wire is a courtesy, the post is already live
                pass

    def perform_update(self, serializer):
        instance = serializer.save()
        # An edit is announced by id only: each open tab that holds the row
        # re-reads it through the visibility-checked detail door itself.
        try:
            from apps.common import pulse
            pulse.to_site('post_changed', id=str(instance.pk), author=instance.author.username)
        except Exception:  # noqa: BLE001 - the edit is saved; the wire is a courtesy
            pass

    def destroy(self, request, *args, **kwargs):
        """A post with coins still behind it is not the author's to erase quietly.

        The payer bought reach for this exact row; deleting it underneath the run
        leaves an advert that opens nothing and a bill that cannot be shown to have
        delivered. Ending the campaign is one tap on their own promotions page, and
        after that the delete door is theirs again.
        """
        post = self.get_object()
        locked = suspended_hold(post)
        if locked:
            return locked
        if hold_on_target(post.pk):
            return Response({'detail': PROMO_HOLD}, status=status.HTTP_409_CONFLICT)
        return super().destroy(request, *args, **kwargs)

    def perform_destroy(self, instance):
        post_id, author = str(instance.pk), instance.author.username
        instance.delete()
        try:
            from apps.common import pulse
            pulse.to_site('post_gone', id=post_id, author=author)
            pulse.to_staff('post_gone', id=post_id, author=author)
        except Exception:  # noqa: BLE001 - the row is gone; the wire is a courtesy
            pass

    @property
    def paginator(self):
        """`order=views` sorts on a count instead of a timestamp, so that shelf
        walks its own index and needs a cursor built for it. Both shelves hand
        their signed-out readers the same bounded walk."""
        if self.request is not None and self.request.query_params.get('order') == 'views':
            if not hasattr(self, '_views_paginator'):
                self._views_paginator = KeysetPagination(sort_field='views', anon_cap=guest_feed_rows())
            return self._views_paginator
        if not hasattr(self, '_paginator'):
            self._paginator = KeysetPagination(anon_cap=guest_feed_rows())
        return self._paginator


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
def share_post(request, pk):
    """Ask whether the share button may answer, then record one share of one post.

    A GET spends nothing: it is the button asking before it opens the sheet, so a
    reader past the ceiling is stopped where they can see it rather than told nothing
    happened while the link quietly left. A POST is the record itself, and it is
    refused by the same ceiling, so the asking is a courtesy and not the rule.

    The tally is the number of people this post had never been sent to before, not
    the number of times the button was pressed. Sending it to three people is three
    shares; sending it to the same person again is nothing new, so it moves no number
    and adds no weight in the paid queue. A link handed to another app has no person
    to name, so it is remembered once per post for the same reason. A stranger with
    no seat has no pair to keep, and their share counts as it always did — there is
    nothing here to call a repeat.
    """
    # Asking is answered by the same eye as the record: a suspended row's share button
    # is not told it may work, and the author's profile card hides the row anyway.
    if not visible_posts(request.user).filter(pk=pk).exists():
        return Response({'detail': 'No such post.'}, status=status.HTTP_404_NOT_FOUND)
    bucket = f'share:{seat(request)}'
    if request.method == 'GET':
        allowed = room(bucket, 'spam_share_per_minute', 60, 30)
        if allowed:
            return Response({'allowed': True})
        return Response({'allowed': False, 'detail': throttle_text(60), 'retry_in': 60})
    rate(bucket, 'spam_share_per_minute', 60, 30)
    created = _shared_record(request, pk)
    if created:
        Post.objects.filter(pk=pk).update(share_count=F('share_count') + created)
    return Response({
        'share_count': Post.objects.filter(pk=pk).values_list('share_count', flat=True).first(),
        'counted': created,
    })


def _shared_record(request, pk):
    """Write this share down and answer how much of it the platform had not seen."""
    if not request.user.is_authenticated:
        return 1
    named = [int(x) for x in (request.data.get('with') or []) if str(x).isdigit()]
    if named:
        # One read and one write for a whole pick list: the rows that already exist
        # are the ones that are not news, and the rest are counted as they land.
        seen = set(SharedPost.objects.filter(
            user=request.user, post_id=pk, with_user_id__in=named).values_list('with_user_id', flat=True))
        fresh = [x for x in named if x not in seen]
        SharedPost.objects.bulk_create(
            [SharedPost(user=request.user, post_id=pk, with_user_id=x) for x in fresh],
            ignore_conflicts=True)
        return len(fresh)
    made = not SharedPost.objects.filter(
        user=request.user, post_id=pk, with_user__isnull=True).exists()
    if made:
        SharedPost.objects.create(user=request.user, post_id=pk)
    return 1 if made else 0


@api_view(['POST'])
@permission_classes([AllowAny])
def count_view(request, pk):
    """One reel watched. A view is cheap to grant and expensive to fake, so the
    limit is generous and the count is a tally rather than a unique-audience measure.
    It is counted per person, not per address: two hundred readers out of one college
    wifi are two hundred people, and a reel still plays when its counter refuses."""
    rate(f'view:{seat(request)}', 'spam_view_per_minute', 60, 120)
    if not visible_posts(request.user).filter(pk=pk).exists():
        return Response({'detail': 'No such post.'}, status=status.HTTP_404_NOT_FOUND)
    Post.objects.filter(pk=pk).update(views=F('views') + 1)
    return Response({'views': Post.objects.filter(pk=pk).values_list('views', flat=True).first()})


@api_view(['GET'])
@permission_classes([AllowAny])
def feed(request):
    """Newest-first ordinary feed; matching promoted posts lead the first page.

    A stranger's first page is the one answer every anonymous client asks for, so
    it is served from a short cache and the database hears the question once per
    quarter-minute instead of once per stranger. Only page one is cached: a
    cursor is caller-chosen text, and every unique one would plant an entry of
    its own. The cache skips nothing a stranger's page would have done — the
    promotion desk answers nobody who is not signed in, and the impression
    ledger only moves for people it can name.
    """
    if not request.user.is_authenticated and not request.query_params.get('cursor'):
        key = f'feed-anon:{request.get_full_path()}'
        cached = cache.get(key)
        if cached is not None:
            return Response(cached)
        response = _feed_page(request)
        seconds = guest_feed_seconds()
        if seconds:
            cache.set(key, response.data, seconds)
        return response
    return _feed_page(request)


def _feed_page(request):
    following = bool(request.query_params.get('following'))
    # Paid cards wait for the gap the desk set, then drop into the middle of the
    # page: the reader meets the advert among the posts they came for, not over
    # them.
    dial = None
    promos = []
    ascending = request.query_params.get('order') == 'oldest'
    # The reels shelf is this same economy with one thing taken out: a moving
    # picture. Filtering here rather than at the bare post list is what lets a
    # paid clip be chosen, spaced, labelled and metered exactly as a paid photo
    # post is — a shelf that read past this door would show adverts nobody
    # placed and charge the payer for none of them.
    media = (request.query_params.get('media') or '').strip()
    shelf = media if media in ('video', 'image') else None
    if not following and not ascending:
        # On every page rather than only the first: the reach a package sells is
        # counted in people, and a reader who scrolls four pages and meets one
        # campaign was sold a quarter of the run they bought. How many a single
        # person is offered at all is the desk's daily cap, not this line.
        promos, dial = plan(request.user, KeysetPagination.page_size, target_type='post')
        promos = [p for p in promos if p.target_id.isdigit()]
    promo_ids = [int(p.target_id) for p in promos]
    promo_by_post = {promo_id: promo for promo_id, promo in zip(promo_ids, promos)}
    qs = visible_posts(request.user)
    if shelf:
        qs = qs.filter(Exists(PostMedia.objects.filter(post=OuterRef('pk'), kind=shelf)))
    if following:
        # The Following tab is exactly the people the viewer chose; nobody gets
        # sponsored posts or strangers there, and an anonymous visitor gets nothing.
        qs = qs.none() if not request.user.is_authenticated else qs.filter(
            Exists(Follow.objects.filter(
                followee=OuterRef('author'), follower=request.user, status=Follow.Status.ACCEPTED,
            ))
        )
    if promo_ids:
        qs = qs.exclude(pk__in=promo_ids)
    paginator = KeysetPagination(anon_cap=guest_feed_rows())
    rows = paginator.paginate_queryset(qs, request)
    data = PostSerializer(rows, many=True, context={'request': request}).data
    # A campaign may meet this reader several times today, up to the repeat dial,
    # and until then it holds its paid card. Once the day's seats are spent its post
    # sinks back into the ordinary walk below, marked as promoted there too, or the
    # payer's advert turns up twice and only the copy nobody paid for wears the label.
    mark_promoted(data, user=request.user)
    if promo_ids:
        # The sponsored slot is still a post: a private author or a followers-only
        # ad must not reach a stranger because somebody paid for it.
        found = {p.pk: p for p in visible_posts(request.user).filter(
            pk__in=promo_ids, status=Post.Status.LIVE
        )}
        if shelf:
            # A campaign bought for a photo post has no place in a stack of clips,
            # and putting one there would spend a slot the payer was told they had.
            carrying = set(PostMedia.objects.filter(
                post_id__in=list(found), kind=shelf,
            ).values_list('post_id', flat=True))
            found = {pk: post for pk, post in found.items() if pk in carrying}
        served = [promo_by_post[post_id] for post_id in promo_ids if post_id in found]
        lead = PostSerializer([found[post_id] for post_id in promo_ids if post_id in found],
                              many=True, context={'request': request}).data
        for item, promo in zip(lead, served):
            item['promoted'] = True
            item['promo_id'] = promo.pk
            item['promo'] = promo_card(promo)
        # The gap the desk asked for is measured in ordinary posts, and only the
        # cards that really got a row are written to the ledger.
        data, shown = place(lead, served, data, dial['gap'])
        serving(request.user, shown)
    return paginator.get_paginated_response(data)
