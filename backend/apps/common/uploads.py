"""Media uploads: the client sends bytes, the API returns a URL it can be trusted to render.

Pictures and clips are kept as rows that outlive the server they were sent to (see
apps/common/media.py), and the database still only ever stores the resulting URL.
"""

import secrets

from django.conf import settings
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .features import notice as feature_notice
from .media import PDF_MAX, PDF_TYPE, save_upload

MAX_BYTES = 150 * 1024 * 1024
IMAGE_TYPES = {'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'}
VIDEO_TYPES = {'video/mp4', 'video/webm', 'video/quicktime'}
# The suffix has to agree with the type the server just accepted. A client that
# re-encoded a PNG into JPEG keeps the old name, and a .png full of JPEG bytes is
# refused by the browser — see apps/common/media.py.
EXTENSIONS = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
    'image/gif': '.gif', 'image/avif': '.avif',
    'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
    'application/pdf': '.pdf',
}
PDF_HEAD = b'%PDF-'


def _kind(content_type):
    if content_type in IMAGE_TYPES:
        return 'image'
    if content_type in VIDEO_TYPES:
        return 'video'
    if content_type == PDF_TYPE:
        return 'pdf'
    return None


# The first bytes of every format the door accepts, and what each claim is allowed to
# name. The declared type is what the client chose to say; these are the bytes the file
# actually starts with, and a receipt, a script or a renamed archive does not start like
# a picture however confidently the request labels it.
_SIGNATURES = (
    ('image/jpeg', lambda head: head[:3] == b'\xff\xd8\xff'),
    ('image/png', lambda head: head[:8] == b'\x89PNG\r\n\x1a\n'),
    ('image/gif', lambda head: head[:6] in (b'GIF87a', b'GIF89a')),
    ('image/webp', lambda head: head[:4] == b'RIFF' and head[8:12] == b'WEBP'),
    ('image/avif', lambda head: head[4:8] == b'ftyp' and head[8:12].rstrip(b'\x00') in
     (b'avif', b'avis', b'mif1', b'msf1')),
    ('video/mp4', lambda head: head[4:8] == b'ftyp'),
    # QuickTime files written by tools older than the ftyp era open on their first
    # ISO-BMFF box instead, so the claim is met by any box header a movie can open on.
    ('video/quicktime', lambda head: head[4:8] in
     (b'ftyp', b'moov', b'mdat', b'free', b'skip', b'wide', b'pnot')),
    ('video/webm', lambda head: head[:4] == b'\x1a\x45\xdf\xa3'),
)


def _matches_type(upload, content_type):
    """Whether the bytes open like the format the request claims they are.

    Every refusal here is a file that would have been stored under a picture's name
    and served with a picture's headers. The check reads the same sixteen bytes the
    serving side already sniffs (see apps/common/media.py), so the two ends of the
    pipe agree on what a file is instead of one end hoping.
    """
    probe = None
    for claimed, test in _SIGNATURES:
        if claimed == content_type:
            probe = test
            break
    if probe is None:
        # The PDF claim is verified by its own reader below; anything else allowed
        # through would have to have no signature, which is no format here.
        return True
    try:
        upload.seek(0)
        head = upload.read(16)
        upload.seek(0)
    except (AttributeError, OSError, ValueError):
        return False
    return bool(head) and probe(head)


def _is_pdf(upload):
    """Whether the bytes say PDF, which is the only claim a filename gets to make.

    Without this, a member's "receipt" is whatever the client declared it to be, and
    the desk opens a file whose first five bytes turned out to be something else.
    """
    try:
        upload.seek(0)
        head = upload.read(len(PDF_HEAD))
        upload.seek(0)
    except (AttributeError, OSError, ValueError):
        return False
    return head == PDF_HEAD


def video_max():
    """How heavy a clip this door takes: the desk's row, clamped to the wall.

    The number used to be a constant of twenty megabytes, chosen for a deployment that
    kept clips inside database rows. This box has a bucket now, and a client who wants
    roomier clips gets a setting rather than a release. `MAX_BYTES` stays a constant
    because it is the ceiling that protects the worker holding the file, whichever kind
    the file turns out to be, and because the web server in front of it was sized to it.
    """
    wall = MAX_BYTES // 1024 ** 2
    try:
        from apps.adminpanel import settings_store
        asked = int(settings_store.get('limit_video_mb') or wall)
    except Exception:  # noqa: BLE001 - no desk table to read means the wall stands
        asked = wall
    return max(1, min(asked, wall)) * 1024 ** 2


def photo_max():
    """The same idea for a still: the desk's row, clamped to the same wall.

    The composer has measured photos against this row all along, and `/api/limits/`
    publishes it, but the door itself only ever carried one ceiling for every file,
    so a photo three times the published rule still landed. The rule a client is
    shown is now the rule the server keeps.
    """
    wall = MAX_BYTES // 1024 ** 2
    try:
        from apps.adminpanel import settings_store
        asked = int(settings_store.get('limit_photo_mb') or wall)
    except Exception:  # noqa: BLE001 - no desk table to read means the wall stands
        asked = wall
    return max(1, min(asked, wall)) * 1024 ** 2


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def upload(request):
    upload = request.FILES.get('file')
    if not upload:
        return Response({'detail': 'No file received.'}, status=400)
    kind = _kind(upload.content_type or '')
    if not kind:
        return Response({'detail': 'Only JPEG, PNG, WebP, GIF, AVIF, MP4, WebM, MOV or PDF files are allowed.'}, status=400)
    # The declared type is a claim, and the claim is checked against the bytes before
    # anything is stored: a picture-shaped script or a renamed archive is refused here
    # rather than served later with a picture's headers.
    if kind in ('image', 'video') and not _matches_type(upload, upload.content_type):
        return Response({'detail': 'That file is not the picture or clip its type claims to be.'}, status=400)
    if kind == 'video':
        # The composer hides the reel choice when the desk closes it, and this is the
        # same answer for a client that never got that message. A photo still uploads:
        # the door that shut was the moving-picture one, not attaching anything.
        refused = feature_notice('video')
        if refused:
            return refused
    if upload.size > MAX_BYTES:
        return Response({'detail': f'File is larger than {MAX_BYTES // 1024 ** 2} MB.'}, status=400)
    # A receipt is pages of text and a stamp, so it gets its own ceiling rather than
    # the one a video needs, and it is the only type here verified by its bytes: what
    # comes back out is opened by a person at the bank desk.
    if kind == 'pdf':
        if upload.size > PDF_MAX:
            return Response({
                'detail': f'A payment PDF has to be under {PDF_MAX // 1024 // 1024} MB, '
                          f'this one is {round(upload.size / 1024 ** 2, 1)} MB.',
            }, status=400)
        if not _is_pdf(upload):
            return Response({'detail': 'That file is not a PDF, whatever its name says.'}, status=400)
    # The clip ceiling is the post-limits desk's row, so the file a member is asked to
    # stay under is the file that lands. The composers read the same number off
    # `/api/meta/`, which is published from this function rather than a second constant.
    if kind == 'video':
        ceiling = video_max()
        if upload.size > ceiling:
            return Response({
                'detail': f'A clip heavier than {ceiling // 1024 ** 2} MB is not accepted. '
                          'Trim it shorter or export it at a lower quality.',
            }, status=400)
    # The photo rule the composer and the limits desk publish, kept by the door too.
    if kind == 'image':
        ceiling = photo_max()
        if upload.size > ceiling:
            return Response({
                'detail': f'A photo heavier than {ceiling // 1024 ** 2} MB is not accepted. '
                          'Compress it or choose a smaller one.',
            }, status=400)

    extension = EXTENSIONS[upload.content_type]
    name = f'uploads/{secrets.token_hex(12)}{extension}'.lower()
    path = save_upload(name, upload)
    url = request.build_absolute_uri(f'{settings.MEDIA_URL}{path}')
    return Response({'url': url, 'kind': kind, 'bytes': upload.size}, status=201)
