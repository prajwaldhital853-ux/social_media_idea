from django.db.models import Q
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, BasePermission, IsAuthenticated, IsAuthenticatedOrReadOnly, SAFE_METHODS
from rest_framework.response import Response

from apps.common.api import notice_map
from apps.common.features import notice as feature_notice
from apps.common.pagination import KeysetPagination
from apps.common.rules import blocked_wording
from apps.promotions.models import Promotion
from apps.promotions.services import hold_on_target, live_campaigns, plan, place, promo_card, serving

from .models import Listing, ListingImage

# A moderator approved one picture and one price, and the coins are buying reach for
# exactly that. Rewriting it, marking it sold or taking it down while the run is open
# changes what the bought audience is shown without a second look, so every door that
# moves the row waits for the campaign.
PROMO_HOLD = ('This listing is under a promotion, or its promotion request is still waiting for '
              'approval. Changing it would alter what people are being shown without a fresh '
              'review. End the promotion first, then edit or take down the listing.')

# The same sentence the post and comment doors answer with: a suspended ad is readable
# by the seller and readable only, so the refusal has to be said out loud now that the
# row is no longer invisible.
SUSPENDED_HOLD = (
    'That listing is suspended. It stays on your profile as a reminder and cannot be changed.'
)


def suspended_hold(listing):
    if listing.status not in (Listing.Status.REMOVED, Listing.Status.HIDDEN):
        return None
    return Response({'detail': SUSPENDED_HOLD}, status=status.HTTP_403_FORBIDDEN)


class ListingImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ListingImage
        fields = ['id', 'url', 'position']
        read_only_fields = ['id']


class ListingListSerializer(serializers.ListSerializer):
    def to_representation(self, data):
        rows = list(data.all() if hasattr(data, 'all') else data)
        request = self.context.get('request')
        self.context['_listing_notices'] = notice_map('listing', [row.pk for row in rows], request)
        self.context['_listing_promos'] = live_campaigns(
            [row.pk for row in rows], Promotion.Target.LISTING, user=getattr(request, 'user', None))
        return [self.child.to_representation(row) for row in rows]


class ListingSerializer(serializers.ModelSerializer):
    seller_username = serializers.CharField(source='seller.username', read_only=True)
    seller_name = serializers.CharField(source='seller.profile.display_name', read_only=True)
    images = ListingImageSerializer(many=True, required=False)
    notices = serializers.SerializerMethodField()
    promoted = serializers.SerializerMethodField()
    promo = serializers.SerializerMethodField()

    class Meta:
        model = Listing
        fields = [
            'id', 'seller', 'seller_username', 'seller_name', 'title', 'description',
            'price', 'currency', 'category', 'condition', 'location', 'image_url',
            'status', 'created_at', 'images', 'notices', 'promoted', 'promo',
        ]
        read_only_fields = ['id', 'seller', 'status', 'created_at']
        list_serializer_class = ListingListSerializer

    def get_notices(self, obj):
        # A page fills this once; a single read asks for its own row.
        if '_listing_notices' not in self.context:
            self.context['_listing_notices'] = notice_map('listing', [obj.pk], self.context.get('request'))
        return self.context['_listing_notices'].get(str(obj.pk), [])

    def campaign(self, obj):
        """The ad bought on this offer, or None. One lookup for the whole page.

        A page answers through the list serializer, which already asked the question
        for this reader; a single read asks for itself, so an offer opened from a
        shared link wears the paid line only for the towns the seller named.
        """
        if '_listing_promos' not in self.context:
            request = self.context.get('request')
            self.context['_listing_promos'] = live_campaigns(
                [obj.pk], Promotion.Target.LISTING, user=getattr(request, 'user', None))
        return self.context['_listing_promos'].get(str(obj.pk))

    def get_promoted(self, obj):
        return self.campaign(obj) is not None

    def get_promo(self, obj):
        promo = self.campaign(obj)
        return promo_card(promo) if promo else None

    def validate_price(self, value):
        if value < 1:
            raise serializers.ValidationError('Price must be at least 1.')
        return value

    def validate_images(self, value):
        if len(value) > 5:
            raise serializers.ValidationError('At most 5 photos per listing.')
        return value

    def validate_description(self, value):
        if len((value or '').split()) > 500:
            raise serializers.ValidationError('Description must be 500 words or fewer.')
        return value

    def create(self, validated_data):
        images = validated_data.pop('images', [])
        listing = Listing.objects.create(**validated_data)
        for position, item in enumerate(images):
            ListingImage.objects.create(listing=listing, position=position, **item)
        return listing

    def update(self, instance, validated_data):
        images = validated_data.pop('images', None)
        for field, value in validated_data.items():
            setattr(instance, field, value)
        instance.save()
        if images is not None:
            instance.images.all().delete()
            for position, item in enumerate(images):
                ListingImage.objects.create(listing=instance, position=position, **item)
        return instance


class IsSellerOrReadOnly(BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.method in SAFE_METHODS or obj.seller_id == request.user.id


class ListingViewSet(viewsets.ModelViewSet):
    serializer_class = ListingSerializer
    permission_classes = [IsAuthenticatedOrReadOnly, IsSellerOrReadOnly]

    def create(self, request, *args, **kwargs):
        """A listing naming something the console forbids is answered, not saved.

        The closed marketplace is answered first: a greyed "sell" button is the app's
        half of the rule, and this is the half a hand-written request cannot skip.
        """
        refused = feature_notice('marketplace')
        if refused:
            return refused
        refused = blocked_wording(request, 'listing')
        if refused:
            return refused
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        """So is an edit that puts the wording back in afterwards. Neither one runs on
        an ad the console took down: the seller reads it, and reads it as it stands."""
        refused = feature_notice('marketplace')
        if refused:
            return refused
        listing = self.get_object()
        locked = suspended_hold(listing)
        if locked:
            return locked
        if hold_on_target(listing.pk, Promotion.Target.LISTING):
            return Response({'detail': PROMO_HOLD}, status=status.HTTP_409_CONFLICT)
        refused = blocked_wording(request, 'listing')
        if refused:
            return refused
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        """Taking your own ad down is still using the marketplace, so it waits too."""
        refused = feature_notice('marketplace')
        if refused:
            return refused
        listing = self.get_object()
        locked = suspended_hold(listing)
        if locked:
            return locked
        if hold_on_target(listing.pk, Promotion.Target.LISTING):
            return Response({'detail': PROMO_HOLD}, status=status.HTTP_409_CONFLICT)
        return super().destroy(request, *args, **kwargs)

    def get_queryset(self):
        qs = Listing.objects.select_related('seller__profile').prefetch_related('images')
        user = self.request.user
        params = self.request.query_params
        taken_down = Q(status=Listing.Status.REMOVED) | Q(status=Listing.Status.HIDDEN)
        staff_walk = user.is_authenticated and user.is_staff and params.get('status')
        if getattr(self, 'action', None) == 'retrieve':
            # A deleted or held ad still answers its own link, for its seller and
            # for the moderator who took it down, so both read "not available"
            # instead of a load error.
            if not (user.is_authenticated and user.is_staff):
                stranger = taken_down if not user.is_authenticated else taken_down & ~Q(seller=user)
                qs = qs.exclude(stranger)
        elif not staff_walk:
            # The grid is a page of live offers for everyone: the seller who
            # deleted an ad and the staff who moderates it both reach the archive
            # on purpose, and nobody gets a hidden row padding an ordinary page.
            # The one exception is the seller's own shelf, where a taken-down ad
            # stays as the reminder that it was taken down. Other people's rows do
            # not come back for anybody. The write doors widen the same way, so the
            # seller hears the sentence about the suspension instead of a load error.
            own = user.is_authenticated and (
                params.get('mine')
                or (params.get('seller') or '').lower() == (user.username or '').lower()
                or getattr(self, 'action', None) in ('update', 'partial_update', 'destroy'))
            gone = taken_down if not own else (taken_down & ~Q(seller=user))
            qs = qs.exclude(gone)
            # A sold offer has nothing left to buy, so it walks out of the browse
            # grid the moment it is marked. It stays on the seller's own shelf and
            # on the page that names a seller, where "sold" is the answer a reader
            # went there to see.
            if not (params.get('mine') or params.get('seller')):
                qs = qs.exclude(status=Listing.Status.SOLD)
        if params.get('seller'):
            qs = qs.filter(seller__username=params['seller'])
        if params.get('mine') and user.is_authenticated:
            qs = qs.filter(seller=user)
        if params.get('category'):
            qs = qs.filter(category__iexact=params['category'])
        if params.get('status'):
            qs = qs.filter(status=params['status'])
        if params.get('location'):
            qs = qs.filter(location__icontains=params['location'])
        if params.get('min'):
            qs = qs.filter(price__gte=params['min'])
        if params.get('max'):
            qs = qs.filter(price__lte=params['max'])
        if params.get('q'):
            needle = params['q']
            qs = qs.filter(Q(title__icontains=needle) | Q(description__icontains=needle))
        return qs

    def list(self, request, *args, **kwargs):
        """The browse grid carries the paid slot; a shelf somebody searched does not.

        Somebody's own offers, an archive walk and a word search are answers to a
        question the reader asked, and an advert for something else is not what they
        asked for. A category or price filter stays eligible: the ad is looked up
        through the very same walk, so a campaign outside the window the reader set
        is simply never placed and never charged.
        """
        asked = any(request.query_params.get(name) for name in ('seller', 'mine', 'status', 'q'))
        promos, dial = ([], None) if asked else plan(
            request.user, KeysetPagination.page_size, target_type='listing')
        promos = [p for p in promos if str(p.target_id or '').isdigit()]
        ids = [int(p.target_id) for p in promos]
        shelf = self.filter_queryset(self.get_queryset())
        qs = shelf.exclude(pk__in=ids) if ids else shelf
        page = self.paginate_queryset(qs)
        data = self.get_serializer(page, many=True).data
        if not ids:
            return self.get_paginated_response(data)
        # A paid card is still an offer: sold, taken down, or outside the price and
        # category window the reader asked for means they never see it, so the ledger
        # never counts it either.
        by_promo = {int(p.target_id): p for p in promos}
        found = {row.pk: row for row in shelf.filter(
            pk__in=ids, status=Listing.Status.ACTIVE)}
        served = [by_promo[i] for i in ids if i in found]
        cards = self.get_serializer([found[i] for i in ids if i in found], many=True).data
        data, shown = place(cards, served, data, dial['gap'])
        serving(request.user, shown)
        return self.get_paginated_response(data)

    def perform_create(self, serializer):
        listing = serializer.save(seller=self.request.user)
        try:
            from apps.common import pulse
            pulse.to_site('listing_new', id=str(listing.pk), seller=listing.seller.username)
        except Exception:  # noqa: BLE001 - the ad is live; the wire is a courtesy
            pass

    def perform_update(self, serializer):
        listing = serializer.save()
        try:
            from apps.common import pulse
            pulse.to_site('listing_changed', id=str(listing.pk), seller=listing.seller.username)
        except Exception:  # noqa: BLE001 - the edit is saved; the wire is a courtesy
            pass

    def perform_destroy(self, instance):
        listing_id, seller = str(instance.pk), instance.seller.username
        instance.delete()
        try:
            from apps.common import pulse
            pulse.to_site('listing_gone', id=listing_id, seller=seller)
        except Exception:  # noqa: BLE001 - the row is gone; the wire is a courtesy
            pass


@api_view(['GET'])
@permission_classes([AllowAny])
def categories(request):
    """The shelves a seller can pick from, in the order the console put them.

    The admin console owns this list: a category added there shows up here, and
    one switched off stops showing up. A label that already sits on live listings
    but was never written down stays on the shelf, because hiding it would take
    down listings whose owners never chose it, and the console cannot switch off
    a name it has never heard.
    """
    from apps.adminpanel import policy

    named = policy.category_names()
    written_down = {name.lower() for name in policy.category_names(active_only=False)}
    untracked = sorted({
        label.strip()
        for label in Listing.objects.exclude(status='removed').exclude(category='')
        .values_list('category', flat=True)
        if label.strip() and label.strip().lower() not in written_down
    })
    return Response({'results': named + untracked})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def set_status(request, pk, action):
    refused = feature_notice('marketplace')
    if refused:
        return refused
    listing = Listing.objects.filter(pk=pk, seller=request.user).first()
    if not listing:
        return Response({'detail': 'Not your listing.'}, status=404)
    locked = suspended_hold(listing)
    if locked:
        return locked
    if hold_on_target(listing.pk, Promotion.Target.LISTING):
        return Response({'detail': PROMO_HOLD}, status=status.HTTP_409_CONFLICT)
    if action == 'sold' and listing.status == 'active':
        listing.status = Listing.Status.SOLD
    elif action == 'relist' and listing.status == 'sold':
        listing.status = Listing.Status.ACTIVE
    elif action == 'remove' and listing.status in (Listing.Status.ACTIVE, Listing.Status.SOLD):
        # Deleting your own ad is a status change, not a row delete: a buyer who
        # already saved or messaged about it still needs the history to resolve.
        listing.status = Listing.Status.REMOVED
    else:
        return Response({'detail': 'Invalid transition.'}, status=400)
    listing.save(update_fields=['status'])
    try:
        from apps.common import pulse
        pulse.to_site('listing_changed', id=str(listing.pk), seller=listing.seller.username)
    except Exception:  # noqa: BLE001 - the status is saved; the wire is a courtesy
        pass
    return Response(ListingSerializer(listing).data)