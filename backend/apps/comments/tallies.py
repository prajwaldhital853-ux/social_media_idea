"""The comment numbers the site wears are stored columns, not per-read counts.

Three columns carry them: `Post.comment_count` for the thread tally under a card,
`PostMedia.comment_count` for the number beside one picture, and
`Comment.reply_count` for a row's own "N replies". They all follow one rule, the
rule `apps.common.api.comment_totals` reads from the rows: a comment counts while
it is live and its parent is live or absent.

Two shapes of write keep them true.

`add` and `drop` move one number by what the row is worth. A create is a pure
delta, so it needs no lock: the atomic `F()` update settles two comments landing
on the same post at the same moment in whichever order they arrive.

`reconcile` recomputes instead. Every door that moves more than one row at once
goes through it, because a takedown buries a thread and the replies under it leave
the tally too, which is a number no single delta can name. It is also the heal for
anything written straight through the ORM, and it is safe to run twice.
"""

from django.db.models import F
from django.db.models.functions import Greatest

from apps.posts.models import Post, PostMedia

from .models import Comment

LIVE = Comment.Status.LIVE


def _post(post_id, delta):
    Post.objects.filter(pk=post_id).update(
        comment_count=Greatest(F('comment_count') + delta, 0))


def _photo(post_id, position, delta):
    PostMedia.objects.filter(post_id=post_id, position=position).update(
        comment_count=Greatest(F('comment_count') + delta, 0))


def _replies(comment_id, delta):
    Comment.objects.filter(pk=comment_id).update(
        reply_count=Greatest(F('reply_count') + delta, 0))


def add(comment):
    """One row landed on a post: move the tallies it belongs to.

    The API door refuses a reply to a comment that is not up, so through it a new
    row always counts. A row written straight through the ORM under a held parent
    is skipped here exactly as the count would have skipped it.
    """
    parent = comment.parent
    if parent is not None:
        _replies(parent.pk, 1)
        if parent.status != LIVE:
            return
    _post(comment.post_id, 1)
    if comment.media_index is not None:
        _photo(comment.post_id, comment.media_index, 1)


def _thread(root):
    """The row and everything hanging under it, since a delete takes the lot."""
    rows = [{'pk': root.pk, 'post_id': root.post_id, 'parent_id': root.parent_id,
             'status': root.status, 'media_index': root.media_index}]
    seen = {root.pk}
    frontier = [root.pk]
    while frontier:
        batch = Comment.objects.filter(parent_id__in=frontier).values(
            'pk', 'post_id', 'parent_id', 'status', 'media_index')
        frontier = []
        for row in batch:
            if row['pk'] in seen:
                continue
            seen.add(row['pk'])
            rows.append(row)
            frontier.append(row['pk'])
    return rows


def drop(root):
    """A row is gone for good, with its thread. Returns every row the delete takes.

    The subtraction is not one. Five live rows in a thread carried five of the
    tally, a reply left under a comment that moderation is holding carried none,
    and each of them sat on a picture of its own.
    """
    rows = _thread(root)
    by = {row['pk']: row for row in rows}
    above_root = LIVE if root.parent_id is None else (
        Comment.objects.filter(pk=root.parent_id).values_list('status', flat=True).first()
    )
    counted = []
    for row in rows:
        if row['status'] != LIVE:
            continue
        if row['parent_id'] is None:
            counted.append(row)
        elif row['pk'] == root.pk:
            if above_root == LIVE:
                counted.append(row)
        elif by[row['parent_id']]['status'] == LIVE:
            counted.append(row)

    per_post, per_photo = {}, {}
    for row in counted:
        per_post[row['post_id']] = per_post.get(row['post_id'], 0) + 1
        if row['media_index'] is not None:
            per_photo[(row['post_id'], row['media_index'])] = \
            per_photo.get((row['post_id'], row['media_index']), 0) + 1
    for post_id, n in per_post.items():
        _post(post_id, -n)
    for (post_id, position), n in per_photo.items():
        _photo(post_id, position, -n)
    if root.parent_id is not None and root.status == LIVE:
        _replies(root.parent_id, -1)
    return [row['pk'] for row in rows]


def reconcile(post_ids):
    """Rewrite the stored numbers for these posts from the rows that are up.

    Only a column that disagrees with the count is written, so a second run costs
    reads and no updates, which is what lets the periodic heal and the seed run it
    over the whole table without churning it.
    """
    keys = [pk for pk in post_ids if pk not in (None, '')]
    moved = {'posts': 0, 'photos': 0, 'replies': 0}
    if not keys:
        return moved
    from apps.common.api import comment_totals, media_totals, reply_totals

    want_posts = comment_totals(keys)
    want_photos = media_totals(keys)
    want_replies = reply_totals(keys)

    posts = [Post(pk=pk, comment_count=want_posts.get(str(pk), 0))
             for pk, stored in Post.objects.filter(pk__in=keys).values_list('pk', 'comment_count')
             if stored != want_posts.get(str(pk), 0)]
    photos = [PostMedia(pk=pk, comment_count=want_photos.get(str(post_id), {}).get(str(position), 0))
              for pk, post_id, position, stored
              in PostMedia.objects.filter(post_id__in=keys).values_list('pk', 'post_id', 'position', 'comment_count')
              if stored != want_photos.get(str(post_id), {}).get(str(position), 0)]
    replies = [Comment(pk=pk, reply_count=want_replies.get(str(pk), 0))
               for pk, stored in Comment.objects.filter(post_id__in=keys).values_list('pk', 'reply_count')
               if stored != want_replies.get(str(pk), 0)]

    if posts:
        Post.objects.bulk_update(posts, ['comment_count'], batch_size=500)
        moved['posts'] = len(posts)
    if photos:
        PostMedia.objects.bulk_update(photos, ['comment_count'], batch_size=500)
        moved['photos'] = len(photos)
    if replies:
        Comment.objects.bulk_update(replies, ['reply_count'], batch_size=500)
        moved['replies'] = len(replies)
    return moved


def reconcile_all(chunk=500):
    """Heal every post on the box, a page of them at a time, oldest first."""
    totals = {'checked': 0, 'posts': 0, 'photos': 0, 'replies': 0}
    last = None
    while True:
        page = Post.objects.order_by('pk').values_list('pk', flat=True)
        keys = list(page.filter(pk__gt=last) if last is not None else page)[:chunk]
        if not keys:
            return totals
        last = keys[-1]
        totals['checked'] += len(keys)
        for key, value in reconcile(keys).items():
            totals[key] += value
