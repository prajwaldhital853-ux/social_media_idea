from django.contrib import admin
from django.conf import settings
from django.urls import include, path, re_path

from apps.common import sync, uploads
from apps.common.config import client_config
from apps.common.errors import server_error
from apps.common.health import health, ping
from apps.common.media import serve_media
from apps.common.seo import sitemap_index
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response


@api_view(['GET'])
@permission_classes([AllowAny])
@authentication_classes([])
def client_meta(request):
    """Everything the SPA needs to render forms before anyone signs in.

    No authentication classes at all, not because the page is secret-free but because
    a seat that has already died would otherwise refuse to let it be read: the cookie
    authenticator raises before the permission check, so an expired or deleted account's
    leftover access cookie answers 401 here and the sign-in form loads with neither a
    bot check nor a Google button.
    """
    return Response(client_config())


urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/meta/', client_meta),
    path('api/health/', health),
    path('api/ping/', ping),
    path('api/sync/', sync.sync),
    path('api/uploads/', uploads.upload),
    path('api/seo/index/', sitemap_index),
    path('api/', include('apps.accounts.urls')),
    path('api/', include('apps.profiles.urls')),
    path('api/', include('apps.follows.urls')),
    path('api/', include('apps.posts.urls')),
    path('api/', include('apps.comments.urls')),
    path('api/', include('apps.reactions.urls')),
    path('api/', include('apps.saved.urls')),
    path('api/', include('apps.messages.urls')),
    path('api/', include('apps.marketplace.urls')),
    path('api/', include('apps.wallet.urls')),
    path('api/', include('apps.notifications.urls')),
    path('api/', include('apps.promotions.urls')),
    path('api/', include('apps.moderation.urls')),
    path('api/', include('apps.adminpanel.urls')),
]

if settings.DEBUG or settings.SERVE_MEDIA:
    # The deployed API has no web server in front of it, so /media comes from
    # Django — with Range support, or the reels feed cannot be seeked.
    urlpatterns += [re_path(r'^media/(?P<path>.*)$', serve_media, name='media')]

# A crash answers a fetch with an HTML page unless this says otherwise, and all a
# client can report about HTML is "something unreadable" — with no id to look up.
handler500 = server_error
