"""Media files served by Django itself, with the byte ranges browsers need.

A deployed API has no web server in front of it, so /media comes out of this
view. Handing the file over wholesale is not enough: a ``<video>`` only seeks
when the server answers Range requests, and reels are seeked by tapping. Nor is
answering them cheaply: each byte leaves through a request worker, so the
response carries validators that let a rewatch cost nothing.
"""

import logging
import os
import re

from django.conf import settings
from django.core.exceptions import SuspiciousOperation
from django.core.files.storage import default_storage
from django.db import connection
from django.http import (
    Http404, HttpResponse, HttpResponseNotModified, HttpResponseRedirect,
    StreamingHttpResponse,
)
from django.utils._os import safe_join
from django.utils.http import http_date, parse_http_date

from . import r2_store
from .models import MediaBlob

logger = logging.getLogger(__name__)

# Only the types the upload view accepts, so nothing served from here can be a
# script or a document the browser would run on this origin.
CONTENT_TYPES = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
    '.mov': 'video/quicktime',
}

RANGE = re.compile(r'^bytes=(\d*)-(\d*)$')
# Every byte leaves through a worker, so the chunk size is a scheduling cost as
# much as a buffer: 256 KB meant eighty reads and eighty yields for one seek of
# a 20 MB clip.
CHUNK = 1024 * 1024
# A re-upload lands under a new name, and the ETag below is mtime and size, so
# a clip the browser still holds cannot be a stale one.
MAX_AGE = 86400

IMAGE_TYPES = {'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'}
VIDEO_TYPES = {'video/mp4', 'video/webm', 'video/quicktime'}
# A payment PDF belongs in a row for the same reason a clip does, but it stays out of
# `CONTENT_TYPES` above: a document the browser renders on this origin is exactly what
# that whitelist was written to keep out. The desk reads it through its own signed
# link, which answers nobody else.
PDF_TYPE = 'application/pdf'
# A bank receipt is a few pages of text and one stamp. Two megabytes is generous for
# either, and the ceiling is what stops an upload door from becoming storage.
PDF_MAX = 2 * 1024 * 1024
# A clip's ceiling is not here: it is the post-limits desk's row, read at the door that
# refuses the file (see apps/common/uploads.py), so a client asking for roomier clips gets
# a setting instead of a release.
BLOB_TYPES = IMAGE_TYPES | VIDEO_TYPES | {PDF_TYPE}
SERVED_TYPES = IMAGE_TYPES | VIDEO_TYPES


def _stores_on_disk(mime):
    """Whether a file of this type belongs on the volume rather than in a row.

    Only what this door is willing to hand out moves. A receipt stays in its row so
    /media keeps refusing it and the desk keeps reading it through a signed link, and
    a type the upload view would not accept was never in a row to begin with.
    """
    return getattr(settings, 'MEDIA_STORE', 'row') == 'disk' and mime in SERVED_TYPES


def save_upload(name, upload):
    """Write the bytes where this box can reach them again.

    Two hosts, two answers. On a hosted demo the database is the only part of the
    stack a rebuild leaves alone, so pictures and clips go into a row under the key
    the URL already names: a file written to that filesystem is gone minutes after
    the next push, which is what made a reel play yesterday and 404 today. On a box
    that mounts its media as a volume the file survives the deploy, and a web server
    can hand it to a browser by itself, which is the reason to have one: a row has no
    way to be read except through a request worker, so every picture on every card
    costs one of the same processes that sign people in.

    The row is written either way. Stripped of its bytes it becomes the list of what
    this account owns and this box is holding, which is what makes a deletion something
    the desk can prove rather than a file a script hopes it found, and what lets the
    retention sweep name an upload nobody references any more.

    Anything the upload endpoint does not recognise still goes to the storage backend.
    """
    if upload.content_type in BLOB_TYPES:
        if upload.content_type != PDF_TYPE and r2_store.live():
            # The bucket is the one place a rebuild cannot erase and a browser can
            # reach without a request worker. The row loses its bytes and keeps its
            # job: the inventory of what this account owns, which is what makes a
            # deletion something the desk can prove. A receipt PDF never takes this
            # branch, because /media must never answer for a document.
            r2_store.put(name, upload.read(), upload.content_type)
            MediaBlob.objects.create(
                key=name, content_type=upload.content_type, size=upload.size, data=b'',
            )
            return name
        if _stores_on_disk(upload.content_type):
            saved = default_storage.save(name, upload)
            MediaBlob.objects.create(
                key=saved, content_type=upload.content_type, size=upload.size, data=b'',
            )
            return saved
        MediaBlob.objects.create(
            key=name, content_type=upload.content_type, size=upload.size, data=upload.read(),
        )
        return name
    return default_storage.save(name, upload)


def _holds_bytes(blob):
    """Whether this row is the file, rather than a note that one exists.

    Reading the row alone was the plan while every upload was a row. A box that stores
    on disk keeps an empty one, so a reader that trusted `data` would answer a member's
    payment screenshot with no bytes at all, and /media would return an empty picture for
    a file sitting a few directories away.
    """
    return bool(blob.data)


def _blob_mime(blob):
    """What a stored row is, from what the upload said or the name it arrived under."""
    return blob.content_type or CONTENT_TYPES.get(os.path.splitext(blob.key)[-1].lower(), '')


def blob_bytes(name):
    """An upload's bytes out of whichever store this box keeps them in.

    Most media leaves through `serve_media`, which looks in the row first. Anything
    read by hand instead has to make the same look: a picture sent after uploads
    moved into rows never reaches the disk, so a disk-only read reports a file the
    database is holding as one that was lost. In the bucket store the row holds no
    bytes either, so the bucket is asked with the same key. `None` here means the
    bytes are in no store this box can reach.
    """
    blob = MediaBlob.objects.filter(key=name).first()
    if blob is not None and _holds_bytes(blob):
        return bytes(blob.data), _blob_mime(blob) or 'application/octet-stream'
    if r2_store.live():
        data = r2_store.get(name)
        if data is not None:
            mime = _blob_mime(blob) if blob else ''
            return data, mime or 'application/octet-stream'
    return None


def _drop_file(name):
    """One file out of the media root, if this box keeps them there."""
    try:
        if default_storage.exists(name):
            default_storage.delete(name)
    except (OSError, ValueError, SuspiciousOperation):
        # A name that never was a path, or a mount that will not give it up. The row
        # is already gone with the account that owned it, so refusing here would
        # leave a half-purged account instead of one leak written in the log.
        logger.warning('media: could not remove %s from the media root', name)


def forget(names):
    """Delete uploads by key, in whichever place this store keeps them.

    A row and a file are two different deletions, and an upload is gone only when
    both have happened. Reading only the table leaves a picture on the disk of a box
    that stores there; reading only the disk leaves the bytes of a receipt in a row
    anybody holding its key can still open.
    """
    keys = [name for name in names if name]
    if not keys:
        return
    MediaBlob.objects.filter(key__in=keys).delete()
    if r2_store.live():
        for key in keys:
            r2_store.delete(key)
        # The bucket is clean; the CDN in front of it is not, until its copy expires.
        # This asks the edge to drop the URLs the same minute the origin does.
        r2_store.purge(keys)
    for key in keys:
        _drop_file(key)


def drop_blob(name):
    """Take one stored file out, row and disk both.

    The retention sweep used to end at the storage backend, which was the whole file
    when uploads lived on disk. Since a receipt is a row instead, that delete cleared
    a path and left the bytes behind, and a purchase the desk was told had been
    cleaned still had its bank slip readable by id. The mirror of the same mistake is
    a box that stores on disk: no row was ever there, and the file is the leak.
    """
    forget([name])


def _true_type(target, declared):
    """What the bytes are, when the suffix the upload arrived with says otherwise.

    Older rows were named from the client's original file, so a canvas's JPEG sits
    under a .png. Saying "image/png" about it is a lie the browser holds against us:
    with nosniff it draws nothing but a broken-image icon.
    """
    if declared not in IMAGE_TYPES:
        return declared
    try:
        with open(target, 'rb') as handle:
            head = handle.read(16)
    except OSError:
        return declared
    if head[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    if head[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png'
    if head[:6] in (b'GIF87a', b'GIF89a'):
        return 'image/gif'
    if head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'image/webp'
    return declared


def _range(header, size):
    """Start, end and status for one Range header; the whole file when absent."""
    match = RANGE.match(header or '')
    if not match or not (match.group(1) or match.group(2)):
        return 0, size - 1, 200
    start_text, end_text = match.groups()
    if start_text:
        start = int(start_text)
        end = int(end_text) if end_text else size - 1
    else:
        # bytes=-N is the last N bytes, which is how a browser probes an mp4
        # trailer when the moov box sits at the end of the file.
        start = max(0, size - int(end_text))
        end = size - 1
    if start >= size or end >= size or end < start:
        return None, None, 416
    return start, end, 206


def _read(handle, length):
    try:
        while length > 0:
            chunk = handle.read(min(CHUNK, length))
            if not chunk:
                return
            length -= len(chunk)
            yield chunk
    finally:
        handle.close()


def _etag(stat):
    """Identity of one file version, taken from its stat rather than its bytes."""
    return f'"m{stat.st_mtime_ns:x}-s{stat.st_size:x}"'


def _tag(value):
    value = value.strip()
    return value[2:] if value.startswith('W/') else value


def _fresh(request, etag, mtime):
    """Whether the client's copy still matches, so no byte has to be read."""
    inm = request.headers.get('If-None-Match')
    if inm:
        # If-None-Match wins over If-Modified-Since (RFC 7232 §6), which is why
        # this returns rather than falling through.
        return any(_tag(candidate) in ('*', _tag(etag)) for candidate in inm.split(','))
    stamp = request.headers.get('If-Modified-Since')
    try:
        # parse_http_date raises on an empty or malformed date rather than
        # answering None, and a request without the header is the common case:
        # every plain <img> arrives here, so an unguarded call 500s all media.
        since = parse_http_date(stamp) if stamp else None
    except ValueError:
        since = None
    # Last-Modified carries whole seconds, so the comparison happens there too.
    return since is not None and int(mtime) <= since


def _blob_window(blob, start, length):
    """One window of a stored file, read without bringing the whole clip into memory.

    A player seeks by asking for slices, and a reel that answers a two-byte probe with
    its entire size would cost the file's worth of RAM per tap on a worker that has
    little of it. Postgres cuts the column for us; anywhere else the row is already in
    hand, so the slice happens there.
    """
    if length <= 0:
        return b''
    if connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT substring(data FROM %s FOR %s) FROM common_mediablob WHERE id = %s',
                (start + 1, length, blob.pk),
            )
            row = cursor.fetchone()
        return bytes(row[0]) if row and row[0] else b''
    return bytes(blob.data)[start:start + length]


def _serve_blob(request, blob):
    """One upload answered from its row, ranges included, so it survives a deploy."""
    size = blob.size
    mime = _blob_mime(blob) or 'application/octet-stream'
    etag = f'"b{blob.pk}-{size:x}"'
    mtime = blob.created_at.timestamp()
    try:
        cached = _fresh(request, etag, mtime)
    except Exception:
        cached = False
    if cached:
        response = HttpResponseNotModified()
        response['Cache-Control'] = f'public, max-age={MAX_AGE}'
        response['ETag'] = etag
        response['Last-Modified'] = http_date(mtime)
        return response

    start, end, status = _range(request.headers.get('Range'), size)
    if status == 416:
        response = HttpResponse(status=416)
        response['Content-Range'] = f'bytes */{size}'
        return response

    body = b'' if request.method == 'HEAD' else _blob_window(blob, start, end - start + 1)
    response = HttpResponse(body, status=status, content_type=mime)
    response['Content-Length'] = str(end - start + 1)
    response['Content-Disposition'] = 'inline'
    response['Accept-Ranges'] = 'bytes'
    response['Cache-Control'] = f'public, max-age={MAX_AGE}'
    response['ETag'] = etag
    response['Last-Modified'] = http_date(mtime)
    response['X-Content-Type-Options'] = 'nosniff'
    if status == 206:
        response['Content-Range'] = f'bytes {start}-{end}/{size}'
    return response


def _r2_redirect(path):
    """A disk miss handed to the bucket's public domain, not a request worker.

    The extension whitelist holds for the bucket too: only the seven types the
    upload door accepts are ever redirected, so nothing a browser would run on
    this origin can arrive here, and no PDF was ever put in the bucket to find.
    """
    if CONTENT_TYPES.get(os.path.splitext(path)[-1].lower()) is None:
        raise Http404
    response = HttpResponseRedirect(f'{settings.R2_PUBLIC_DOMAIN}/{path}')
    # A redirect cached past a deletion would keep pointing at an object the
    # retention sweep already removed, so every miss asks this view again.
    response['Cache-Control'] = 'no-store'
    return response


def serve_media(request, path):
    if request.method not in ('GET', 'HEAD'):
        raise Http404
    blob = MediaBlob.objects.filter(key=path).first()
    if blob is not None and not _holds_bytes(blob):
        # This row is an inventory entry on a box that keeps the bytes on its volume, and
        # the file the rest of this function looks for is the thing it stands for. A key
        # with no file behind it still ends in the 404 below, so nothing that was refused
        # yesterday becomes readable because a row grew an empty column.
        blob = None
    if blob is not None:
        # A receipt PDF sits in a row so it survives a rebuild, and it is the one
        # upload this open door must never hand over: /media/ answers whoever asks,
        # and a browser runs a document on the origin that served it. The desk reads
        # the same bytes through a signed link that closes in two minutes.
        if _blob_mime(blob) not in SERVED_TYPES:
            raise Http404
        return _serve_blob(request, blob)
    try:
        target = safe_join(str(settings.MEDIA_ROOT), path)
    except (ValueError, TypeError, SuspiciousOperation):
        raise Http404
    content_type = CONTENT_TYPES.get(os.path.splitext(target or '')[-1].lower())
    if not target or not content_type or not os.path.isfile(target):
        # In the bucket store the bytes were never on this box's disk: the file
        # lives under the same key in the bucket, whose public domain answers
        # the browser itself.
        if r2_store.live():
            return _r2_redirect(path)
        raise Http404
    try:
        stat = os.stat(target)
    except OSError:
        if r2_store.live():
            return _r2_redirect(path)
        raise Http404

    size = stat.st_size
    try:
        etag = _etag(stat)
        cached = _fresh(request, etag, stat.st_mtime)
    except Exception:
        # Cache validators are an optimisation. If the filesystem hands back a
        # stat this code cannot read, the picture still has to load, so the
        # request falls through to the bytes with no validator at all.
        etag, cached = '', False
    if cached:
        # A rewatch of a cached reel used to read the file again. A 304 must not
        # repeat the entity headers, so it gets its own short response.
        response = HttpResponseNotModified()
        response['Cache-Control'] = f'public, max-age={MAX_AGE}'
        response['ETag'] = etag
        response['Last-Modified'] = http_date(stat.st_mtime)
        return response

    # The type is sniffed from the bytes because a container built by a phone
    # often declares a codec the file does not carry.
    content_type = _true_type(target, content_type)
    start, end, status = _range(request.headers.get('Range'), size)
    if status == 416:
        response = HttpResponse(status=416)
        response['Content-Range'] = f'bytes */{size}'
        return response

    length = end - start + 1
    handle = open(target, 'rb')
    try:
        handle.seek(start)
        if request.method == 'HEAD':
            # Nothing streams from this response, so nothing else closes it.
            handle.close()
            response = HttpResponse(b'', status=status, content_type=content_type)
        else:
            response = StreamingHttpResponse(_read(handle, length), status=status, content_type=content_type)
    except Exception:
        # _read's own finally only runs once the generator starts, which covers
        # a client that hangs up mid-clip; everything else lands here.
        handle.close()
        raise
    response['Content-Length'] = str(length)
    response['Content-Disposition'] = 'inline'
    response['Accept-Ranges'] = 'bytes'
    response['Cache-Control'] = f'public, max-age={MAX_AGE}'
    if etag:
        response['ETag'] = etag
        response['Last-Modified'] = http_date(stat.st_mtime)
    response['X-Content-Type-Options'] = 'nosniff'
    if status == 206:
        response['Content-Range'] = f'bytes {start}-{end}/{size}'
    return response
