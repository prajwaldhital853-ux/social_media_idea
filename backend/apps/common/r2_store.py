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
