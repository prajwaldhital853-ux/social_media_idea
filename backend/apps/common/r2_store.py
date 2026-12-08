"""Cloudflare R2, the bucket media bytes live in when a row is only an inventory entry.

R2 speaks the S3 protocol, so boto3 is the whole client. Media URLs never change
(see apps/common/media.py): an upload still lands under the same /media path and
the row still records who owns it. What changes is where the bytes sit and who
answers the browser: the bucket's public domain, a CDN, instead of a request
worker reading a database row.

A receipt PDF never touches the bucket. /media must never answer for a document,
so PDF bytes stay in the row that only the desk's signed link can read.
"""

import logging

from django.conf import settings

logger = logging.getLogger(__name__)

_CLIENT = None


def live():
    """Whether this deployment keeps media bytes in the bucket at all."""
    return getattr(settings, 'MEDIA_STORE', 'row') == 'r2'


def _client():
    global _CLIENT
    if _CLIENT is None:
        import boto3

        _CLIENT = boto3.client(
            's3',
            endpoint_url=settings.R2_ENDPOINT,
            aws_access_key_id=settings.R2_ACCESS_KEY_ID,
            aws_secret_access_key=settings.R2_SECRET_ACCESS_KEY,
            region_name='auto',
        )
    return _CLIENT


def put(key, data, content_type):
    """One object up, with the validators a browser expects from /media."""
    _client().put_object(
        Bucket=settings.R2_BUCKET,
        Key=key,
        Body=data,
        ContentType=content_type,
        ContentDisposition='inline',
        CacheControl='public, max-age=86400',
    )


def get(key):
    """The object's bytes, or None when the bucket does not have it."""
    from botocore.exceptions import ClientError

    try:
        return _client().get_object(Bucket=settings.R2_BUCKET, Key=key)['Body'].read()
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') in ('NoSuchKey', 'NotFound', '404'):
            return None
        raise


def objects():
    """Every key the bucket holds, with its size, page by page.

    Asked for by the storage card, which cannot walk a directory that is not on
    this box. R2 charges nothing for a read, so the walk costs latency only, and
    the caller caches the answer for minutes rather than per paint.
    """
    paginator = _client().get_paginator('list_objects_v2')
    for page in paginator.paginate(Bucket=settings.R2_BUCKET):
        for obj in page.get('Contents', []):
            yield obj['Key'], obj['Size']


def delete(key):
    """One object out, tolerated when it was never there."""
    from botocore.exceptions import ClientError, BotoCoreError

    try:
        _client().delete_object(Bucket=settings.R2_BUCKET, Key=key)
    except (ClientError, BotoCoreError) as error:
        # The row is already gone with the account that owned it, so refusing here
        # would leave a half-purged account instead of one orphan written in the log.
        logger.warning('r2: could not remove %s from the bucket: %s', key, error)


def purge(keys):
    """Ask the CDN in front of the bucket to drop its copies of these keys, now.

    The bucket answers deletions instantly, but the CDN in front of it has held a
    copy since the first read, and that copy keeps answering until its own TTL runs
    out — which is how a takedown was still reachable for up to a day. This posts
    the object URLs to Cloudflare's purge door. It runs only when the zone id and a
    purge-scoped token are in the environment; without them the deletion stands as
    it did, with the edge copy expiring on the cache header the object was stored
    with, and the reason is one log line the first time, not a pile per key.

    A refusal here is never a failure of the deletion: the row and the object are
    already gone, so the log line is the whole of what a member sees.
    """
    import json
    import urllib.error
    import urllib.request

    zone = getattr(settings, 'CLOUDFLARE_ZONE_ID', '')
    token = getattr(settings, 'CLOUDFLARE_PURGE_TOKEN', '')
    base = getattr(settings, 'R2_PUBLIC_DOMAIN', '')
    if not (zone and token and base):
        return False
    urls = [f'{base}/{str(key).lstrip("/")}' for key in keys if key]
    for start in range(0, len(urls), 30):
        request = urllib.request.Request(
            f'https://api.cloudflare.com/client/v4/zones/{zone}/purge_cache',
            data=json.dumps({'files': urls[start:start + 30]}).encode(),
            headers={
                'Authorization': f'Bearer {token}',
                'Content-Type': 'application/json',
            },
            method='POST',
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as reply:
                answer = json.loads(reply.read().decode() or '{}')
            if not answer.get('success'):
                logger.warning('r2: the CDN refused a purge of %d objects: %s',
                               len(urls[start:start + 30]), answer.get('errors'))
        except (urllib.error.URLError, OSError, ValueError) as error:
            logger.warning('r2: the CDN purge call failed: %s', error)
    return True
