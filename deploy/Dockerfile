# The Exposing API: Daphne (HTTP + WebSocket), Celery worker and Celery beat all
# run from this one image, so one build serves the whole backend.
#
#   docker build -f deploy/Dockerfile -t exposing-api .
#
# The build context is the repository root because `.python-version` and this file
# both live above backend/. Only backend/ is copied in: the Next apps are hosted
# separately and have no business in a Python image.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DJANGO_SETTINGS_MODULE=exposing.settings

# ffmpeg is here because the video pipeline converts uploads on the server. It is
# not called by anything today; installing it now means the conversion work does
# not need a rebuild of the image to start. psycopg and psycopg-binary ship
# manylinux wheels, so no compiler toolchain is needed.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install -r requirements.txt

COPY backend/ ./
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# A non-root user owns everything it has to write: the media spool, the static
# collect, and the sqlite-free scratch Django uses.
RUN useradd --system --create-home --uid 10001 app \
    && mkdir -p /app/media /app/staticfiles \
    && chown -R app:app /app

# collectstatic reads no database, so it belongs in the image rather than at boot.
RUN python manage.py collectstatic --noinput

USER app
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["api"]
