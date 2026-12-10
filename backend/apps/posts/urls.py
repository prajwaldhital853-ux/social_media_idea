from django.urls import path
from rest_framework.routers import DefaultRouter

from .views import PostViewSet, count_view, feed, share_post
from .views_scheduled import scheduled_door, scheduled_item, scheduled_release

router = DefaultRouter()
router.register('posts', PostViewSet, basename='post')

urlpatterns = [
    path('feed/', feed),
    # Ahead of the post list's own detail route, which reads `posts/<pk>/` and would
    # otherwise answer this word as though it were a number.
    path('posts/scheduled/', scheduled_door),
    path('posts/scheduled/<int:pk>/', scheduled_item),
    path('posts/scheduled/<int:pk>/release/', scheduled_release),
    path('posts/<int:pk>/share/', share_post),
    path('posts/<int:pk>/view/', count_view),
] + router.urls