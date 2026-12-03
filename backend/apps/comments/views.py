from django.db import transaction
from django.db.models import Q
from rest_framework import status, viewsets
from rest_framework.permissions import BasePermission, IsAuthenticatedOrReadOnly, SAFE_METHODS
from rest_framework.response import Response

from apps.common.rules import blocked_wording, write_gate
from apps.notifications.services import notify
from apps.posts.models import Post, PostMedia
from apps.posts.views import visible_posts

from . import tallies
from .models import Comment
from .serializers import CommentSerializer


class IsAuthorOrReadOnly(BasePermission):
    def has_object_permission(self, request, view, obj):
        return request.method in SAFE_METHODS or obj.author_id == request.user.id


HOLD = ('That comment is suspended. It stays where it was written as a reminder and '
        'cannot be changed.')


def suspended_hold(comment):
    """The author reads their own taken-down comment; nobody writes over it.

    The thread hid the row from everyone, including the person who wrote it, which left
    them holding a warning about words that appeared nowhere on the platform.
    """
    if comment.status == Comment.Status.LIVE:
        return None
    return Response({'detail': HOLD}, status=status.HTTP_403_FORBIDDEN)


def _pulse_comments(post, *, row=None, deleted_ids=None, parent_id=None, author_id=None):
    """The fresh tally for the room, the full row for readers of this post."""
    from apps.common import pulse
    from apps.profiles.models import Profile

    # The door that got here already moved the stored columns, so the frame reads
    # them back instead of counting the comment table a third time. The number on
    # a card, the number under it and the number this frame carries are then one
    # number, and a page of cards stops paying for two grouped reads to answer
    # what a column knows.
    count = Post.objects.filter(pk=post.pk).values_list('comment_count', flat=True).first() or 0
    photos = {str(position): n for position, n in
              PostMedia.objects.filter(post_id=post.pk).values_list('position', 'comment_count') if n}
    event = {'post_id': str(post.pk), 'comments': count}
    pulse.to_user(post.author_id, 'comment', **event)
    room = post.audience == Post.Audience.PUBLIC and not Profile.objects.filter(
        user_id=post.author_id).values_list('is_private', flat=True).first()
    if room:
        pulse.to_site('comment', **event)
    else:
        # A post the room spray cannot carry still has an audience: its author's
        # followers are exactly the people allowed to read it, and a tally that
        # reaches them leaves no seat showing yesterday's number beside a card
        # that has moved on. The frame stays content-free, one wire per follower,
        # so the count never lands in front of somebody the post itself refuses.
        from apps.follows.models import Follow
        for follower_id in Follow.objects.filter(
            followee_id=post.author_id, status=Follow.Status.ACCEPTED,
        ).values_list('follower_id', flat=True):
            pulse.to_user(follower_id, 'comment', **event)

    detail = {**event, 'action': 'create' if row else 'delete',
              # Each picture of this post carries a number of its own, and the
              # page a reader is standing on has to move with the same row.
              'media_comments': photos}
    if row:
        detail.update(comment=row, comment_id=str(row['id']), author_id=row.get('author'))
    if deleted_ids:
        detail['deleted_ids'] = [str(pk) for pk in deleted_ids]
    if author_id:
        detail['author_id'] = author_id
    if parent_id:
        detail['parent_id'] = str(parent_id)
        detail['parent_replies'] = Comment.objects.filter(pk=parent_id).values_list(
            'reply_count', flat=True).first() or 0
    pulse.to_post(post.pk, 'comment', **detail)
    pulse.to_staff('comment', **{key: value for key, value in detail.items() if key != 'comment'})


class CommentViewSet(viewsets.ModelViewSet):
    serializer_class = CommentSerializer
    permission_classes = [IsAuthenticatedOrReadOnly, IsAuthorOrReadOnly]

    def get_queryset(self):
        user = self.request.user
        # A row the console took down keeps answering the person who wrote it: their own
        # comment stays in the thread, carrying the sentence put over it, instead of
        # vanishing on them. `visible_posts` is the public eye and never widens, so a
        # stranger still loses the whole thread the moment the post itself comes down.
        seen = Q(status=Comment.Status.LIVE)
        if user.is_authenticated:
            seen |= Q(author=user)
        qs = Comment.objects.filter(
            seen, post__in=visible_posts(user),
        ).select_related('author', 'author__profile', 'post')
        post_id = self.request.query_params.get('post')
        if post_id:
            qs = qs.filter(post_id=post_id)
        parent = self.request.query_params.get('parent')
        if parent:
            qs = qs.filter(parent_id=parent)
        media_index = self.request.query_params.get('media_index')
        on_media = media_index is not None and media_index != ''
        if on_media:
            qs = qs.filter(media_index=media_index)
        # The comment stream pages over top-level comments only; replies are a
        # separate keyset under their parent so one long thread cannot hide the
        # rest. A word left on one picture is a comment on the post too, so the
        # post's stream pages over it and the picture's own thread repeats it.
        if self.request.query_params.get('top'):
            qs = qs.filter(parent__isnull=True)
        return qs

    def create(self, request, *args, **kwargs):
        """Words on the console's blocked list are answered, not saved, and so is a
        seat that has run past the comment ceiling the spam desk is holding."""
        refused = blocked_wording(request, 'comment')
        if refused:
            return refused
        gate = write_gate(request, 'comment')
        if gate:
            return gate
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        """So is an edit that puts them back in afterwards, and no edit at all runs on
        a row that is already under a sentence."""
        refused = blocked_wording(request, 'comment')
        if refused:
            return refused
        held = suspended_hold(self.get_object())
        if held:
            return held
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        """Neither is an erasure: the reminder is the point of leaving the row up."""
        held = suspended_hold(self.get_object())
        if held:
            return held
        return super().destroy(request, *args, **kwargs)

    def perform_create(self, serializer):
        with transaction.atomic():
            parent = serializer.validated_data.get('parent')
            # A thread about one picture stays on that picture, whether the reader
            # opened the picture or met its comment in the post's own list.
            folded = ({'media_index': parent.media_index}
                      if parent is not None and parent.media_index is not None
                      and serializer.validated_data.get('media_index') is None else {})
            comment = serializer.save(author=self.request.user, **folded)
            # One row landing moves a tally by one, which an atomic update settles
            # between itself and any other comment arriving on the same post, so
            # this door takes no lock on the post it is speaking under.
            tallies.add(comment)
        post = comment.post
        if comment.parent_id:
            notify(comment.parent.author, self.request.user, 'reply', f'{self.request.user.username} replied to your comment.', 'post', post.pk)
        else:
            notify(post.author, self.request.user, 'comment', f'{self.request.user.username} commented on your post.', 'post', post.pk)
        row = CommentSerializer(comment, context={'request': self.request, '_comment_pulse': True}).data
        row.pop('my_reaction', None)
        row.pop('notices', None)
        _pulse_comments(post, row=row, parent_id=comment.parent_id, author_id=comment.author_id)

    def perform_update(self, serializer):
        """An edit that moves a row re-tallies; one that only changes the words
        leaves the numbers where they are.

        The door lets a reply change its parent, a word change its picture, and a
        held row come back. Each of those moves the row between two different
        answers to "is this counted", and a reply's parent loses or gains it, so the
        honest update is the one read off the rows. A row's own reply count travels
        with it, which is why only these four fields decide the re-tally.

        Words alone are what an edit is nearly always about, and they cost nothing
        here beyond the read that proves they are all that changed.
        """
        before = Comment.objects.filter(pk=serializer.instance.pk).values(
            'post_id', 'parent_id', 'media_index', 'status').first() or {}
        comment = serializer.save()
        shape = ('post_id', 'parent_id', 'media_index', 'status')
        if any(before.get(key) != getattr(comment, key) for key in shape):
            tallies.reconcile([before.get('post_id'), comment.post_id])

    def perform_destroy(self, instance):
        post_id = instance.post_id
        with transaction.atomic():
            # A delete reads the shape of its whole thread before the rows go, so
            # it takes the post's lock while it works: every other delete here is
            # waiting for the same shape. A create only adds one to a number, which
            # is atomic on its own, and no longer queues behind this.
            Post.objects.select_for_update().get(pk=post_id)
            standing = Comment.objects.filter(pk=instance.pk).exists()
            deleted_ids = tallies.drop(instance) if standing else []
            deleted, _ = Comment.objects.filter(pk=instance.pk).delete()
        if deleted:
            post = Post.objects.filter(pk=post_id).first()
            if post:
                _pulse_comments(
                    post, deleted_ids=deleted_ids, parent_id=instance.parent_id,
                    author_id=instance.author_id,
                )