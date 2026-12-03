#!/bin/sh
# One image, four roles. The compose file picks the role with the command; each
# container runs the same code and the same settings, so a worker and an API
# process can never disagree about what a task means.
set -e

role="${1:-api}"

if [ "$role" = "api" ] || [ "$role" = "worker" ] || [ "$role" = "beat" ]; then
    # The migrate one-shot owns schema changes, so these three must not also run
    # them: four workers racing an ALTER TABLE is how a deploy becomes a corrupt
    # migration history. Refuse instead, loudly, with the reason.
    if [ "${SKIP_MIGRATION_CHECK:-0}" != "1" ]; then
        unapplied=$(python manage.py showmigrations --plan 2>/dev/null | grep -c "^\[ \]" || true)
        if [ "${unapplied:-0}" -gt 0 ]; then
            echo "refusing to start: ${unapplied} migration(s) are not applied. Run the migrate service first." >&2
            echo "(set SKIP_MIGRATION_CHECK=1 to start anyway; this leaves the schema behind the code)" >&2
            exit 1
        fi
    fi
fi

case "$role" in
    migrate)
        exec python manage.py migrate --noinput
        ;;

    api)
        # No --proxy-headers: Nginx appends the real address to X-Forwarded-For
        # and the application takes the last hop itself (EXPOSING_NUM_PROXIES).
        # Letting Daphne read the header instead would trust whatever the caller
        # wrote first, which is the one thing the rate limiter must not do.
        exec daphne --server-name exposing -b 0.0.0.0 -p "${PORT:-8000}" exposing.asgi:application
        ;;

    worker)
        # Concurrency is deliberately small and prefetch is one: a video job holds
        # a core for a long time, and a worker that grabs twenty of them starves
        # the API of the CPU they share on a single box.
        exec celery -A exposing worker \
            --loglevel="${CELERY_LOGLEVEL:-INFO}" \
            --concurrency="${CELERY_CONCURRENCY:-2}" \
            --prefetch-multiplier=1 \
            --max-tasks-per-child="${CELERY_MAX_TASKS_PER_CHILD:-50}"
        ;;

    beat)
        exec celery -A exposing beat --loglevel="${CELERY_LOGLEVEL:-INFO}"
        ;;

    shell)
        exec python manage.py shell
        ;;

    *)
        exec "$@"
        ;;
esac
