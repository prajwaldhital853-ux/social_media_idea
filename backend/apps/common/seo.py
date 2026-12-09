"""What the site is willing to tell a search engine about itself.

The map handed to a crawler has to be exactly the set of rows a stranger can open, and the
site already owns that rule: `visible_posts` for what a reader may see, the people door's
member filter for whose profile is a page, and the marketplace grid's live offers for what is
still for sale. Reaching for those three, instead of writing the filters out again here, is
the entire point of this file. A URL that promises a page a stranger is refused at is the one
thing a sitemap is not allowed to do.

These lists are uncapped, which the ordinary feed doors are not. The guest walk is bounded by
the spam desk on purpose, and a map built on it would tell Google to index the newest thirty
posts forever. What is answered here is a set of ids and timestamps in one request, which is
not the repeated-query cost that ceiling exists to stop.
"""

from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from apps.accounts.models import User
from apps.marketplace.models import Listing
from apps.posts.models import PostMedia
from apps.posts.views import visible_posts
from apps.profiles.views import _member_only

# Past this the site needs a sitemap index rather than a longer file, and Google's own ceiling
# is 50,000 addresses apiece. The cut is newest-first, so an old row leaves the map before a
# new one does, which is also what a crawler wants from a site nobody has read in a year.
CEILING = 5000


def _stamp(value):
    return value.isoformat() if value else None


@api_view(['GET'])
@permission_classes([AllowAny])
@authentication_classes([])
def sitemap_index(request):
    """Every public page the site will vouch for right now, as ids and timestamps.

    Read by the website's own server on its way to writing `/sitemap.xml`, and by nothing
    else a member uses. The addresses are assembled there, because the routes belong to that
    app and this door's job is only to say which rows exist.
    """
    readable = visible_posts(request.user)
    posts = [
        {'id': pk, 'at': _stamp(updated)}
        for pk, updated in readable.order_by('-updated_at').values_list('id', 'updated_at')[:CEILING]
    ]

    # A reel's address carries the slot the clip sits in among the post's media, and that
    # slot is the `position` the row was written with, so the two never disagree.
    reels = [
        f'{pk}-{position}'
        for pk, position in PostMedia.objects.filter(
            post_id__in=[row['id'] for row in posts], kind=PostMedia.Kind.VIDEO
        ).values_list('post_id', 'position')
    ]

    profiles = list(
        _member_only(User.objects.filter(is_active=True, profile__is_private=False))
        .order_by('username')
        .values_list('username', flat=True)[:CEILING]
    )

    listings = [
        {'id': pk, 'at': _stamp(created)}
        for pk, created in Listing.objects.filter(status=Listing.Status.ACTIVE)
        .order_by('-created_at')
        .values_list('id', 'created_at')[:CEILING]
    ]

    return Response({'posts': posts, 'reels': reels, 'profiles': profiles, 'listings': listings})
