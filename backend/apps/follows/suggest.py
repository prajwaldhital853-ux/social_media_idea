"""Suggestion candidates justified by the viewer's own follow graph.

An account only earns a Follow button when somebody one edge away from the
viewer is already connected to it, so the reach is walked two hops out from the
person asking rather than ranked over the whole platform.
"""

from django.db.models import Count, Q

from apps.accounts.models import User

from .models import Block, Follow

NEIGHBOR_LIMIT = 1000
# Two ceilings, because this walks the graph on the same request that renders a page.
#
# REACH_NEIGHBORS: how much of the circle is walked, newest edge first. A hundred
# thousand-follower account has a graph whose second degree runs to millions of rows,
# and the twelve names under the rail do not get warmer by walking the four hundredth
# neighbour. EDGE_LIMIT is the same ceiling stated in rows, so the walk stays bounded
# whichever end of the graph is wide.
REACH_NEIGHBORS = 200
EDGE_LIMIT = 5000
ACCEPTED = Follow.Status.ACCEPTED
FOLLOWERS = Count('followers', filter=Q(followers__status=ACCEPTED), distinct=True)


def neighbors_of(user, limit=NEIGHBOR_LIMIT):
    """Everyone one accepted edge away, in either direction, newest edge first.

    Ordered because every caller cuts this list to a window, and an unordered cut
    hands a different reader a different half of somebody's graph.
    """
    rows = (
        Follow.objects.filter(Q(follower=user) | Q(followee=user))
        .exclude(status=Follow.Status.PENDING)
        .order_by('-created_at')
        .values_list('follower_id', 'followee_id', 'created_at')[:limit]
    )
    ids = []
    seen = set()
    for follower_id, followee_id, _when in rows:
        near = followee_id if follower_id == user.pk else follower_id
        if near != user.pk and near not in seen:
            seen.add(near)
            ids.append(near)
    return ids


def suggested_accounts(user, limit=30):
    """[(account, mutual_connections)], best justified first.

    A signed-out visitor has no graph to walk, so they get the accounts the
    platform is proud of; anybody with a session only sees people their own
    circle touches.
    """
    if not user or not user.is_authenticated:
        popular = (
            User.objects.filter(is_active=True, is_staff=False)
            .select_related('profile')
            .annotate(followers_count=FOLLOWERS)
            .order_by('-profile__verified', '-followers_count', 'pk')[:limit]
        )
        return [(row, 0) for row in popular]

    neighbors = neighbors_of(user)
    if not neighbors:
        return []

    # One edge between a neighbour and anybody else is the whole justification,
    # and the number of neighbours behind a candidate is its rank.
    circle = neighbors[:REACH_NEIGHBORS]
    walking = set(circle)
    reach = {}
    edges = (
        Follow.objects.filter(Q(follower__in=circle) | Q(followee__in=circle))
        .exclude(status=Follow.Status.PENDING)
        .values_list('follower_id', 'followee_id')[:EDGE_LIMIT]
    )
    for follower_id, followee_id in edges:
        for near, other in ((follower_id, followee_id), (followee_id, follower_id)):
            if near in walking and other != user.pk:
                reach.setdefault(other, set()).add(near)

    # Someone the viewer already asked about is not a suggestion, and neither is
    # anybody on either side of a block or still waiting on the viewer.
    taken = set(Follow.objects.filter(follower=user).values_list('followee_id', flat=True))
    taken |= set(
        Follow.objects.filter(followee=user, status=Follow.Status.PENDING).values_list('follower_id', flat=True)
    )
    taken |= set(Block.objects.filter(blocker=user).values_list('blocked_id', flat=True))
    taken |= set(Block.objects.filter(blocked=user).values_list('blocker_id', flat=True))

    # The count is decided here, in Python, because it counts distinct neighbours and
    # either direction of an edge can carry one. What the database is asked for is the
    # three columns the tie-break needs, as tuples: the candidate set is as wide as the
    # viewer's circle reaches, and reading every account in it as a full User row with a
    # Profile joined underneath it is what made this door cost more the bigger the
    # platform got. Only the names that survive the ranking are hydrated.
    thin = (
        User.objects.filter(pk__in=set(reach) - taken, is_active=True, is_staff=False)
        .values_list('pk', 'profile__verified')
        .annotate(followers_count=FOLLOWERS)
    )
    ranked = sorted(thin, key=lambda row: (-len(reach[row[0]]), not row[1], -row[2], row[0]))[:limit]
    ids = [row[0] for row in ranked]
    if not ids:
        return []
    hydrated = {
        row.pk: row
        for row in User.objects.filter(pk__in=ids).select_related('profile').annotate(followers_count=FOLLOWERS)
    }
    return [(hydrated[pk], len(reach[pk])) for pk in ids if pk in hydrated]
