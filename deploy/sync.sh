#!/bin/sh
# Push the encrypted dumps and the archived WAL segments to object storage.
#
# copy, never sync: `rclone sync` deletes whatever the destination holds that the
# source does not, so one mis-mounted volume would erase the off-box backup set.
# Age-based deletion here is explicit and narrow.
set -eu

REMOTE="${EXPOSING_OFFSITE_REMOTE:-r2:exposing-backups}"
INTERVAL="${BACKUP_INTERVAL:-3600}"
SRC="${BACKUP_DIR:-/backups}"
WAL_SRC="${WAL_DIR:-/wal}"
DUMP_KEEP="${BACKUP_RETENTION_DAYS:-30}"
# Point-in-time recovery only has to reach seven days back, so WAL is kept one day
# past that and no further. Segments are 16 MB each and a busy day can make hundreds.
WAL_KEEP="${WAL_RETENTION_DAYS:-8}"
# The physical base backup is what that WAL replays onto, so it outlives the segments
# around it rather than being pruned first.
BASE_KEEP="${BASE_RETENTION_DAYS:-30}"
# Members' files. Empty means "not asked for", which is how a box with no bucket for
# them keeps running its database backups instead of failing on a remote that is not set.
MEDIA_REMOTE="${EXPOSING_MEDIA_REMOTE:-}"
MEDIA_SRC="${MEDIA_DIR:-/media}"

stamp() { date -u +%Y%m%d-%H%M%S; }
log() { echo "[exposing-offsite $(stamp)] $*"; }

show() { printf '%s\n' "${1:-}" | grep -v '^$' | tail -4 || true; }

log "pushing ${SRC} and ${WAL_SRC} to ${REMOTE} every ${INTERVAL}s"
[ -n "$MEDIA_REMOTE" ] && log "pushing ${MEDIA_SRC} to ${MEDIA_REMOTE}" || log "EXPOSING_MEDIA_REMOTE is unset: uploads stay on this box only"

while :; do
    if ! out=$(rclone lsd "r2:" 2>&1); then
        show "$out"
        log "WARN: the storage remote is unreachable; retrying next cycle"
    else
        # Dumps. The .sha256 sidecar travels with them so a restore can prove what
        # it fetched is the file that was written.
        if out=$(rclone copy "$SRC" "$REMOTE/db" \
                    --include "exposing-*.dump.enc" --include "exposing-*.dump.enc.sha256" \
                    --transfers 4 --checkers 8 2>&1); then
            rclone delete "$REMOTE/db" --min-age "${DUMP_KEEP}d" \
                --include "exposing-*.dump.enc*" >/dev/null 2>&1 || true
            log "dumps copied, retention ${DUMP_KEEP}d applied"
        else
            show "$out"
            log "WARN: dump copy failed"
        fi

        # A half-copied WAL set is worse than none: restoring to a chosen moment
        # needs an unbroken run of segments. --checksum re-verifies what is already
        # up there instead of trusting the size and mtime alone.
        if out=$(rclone copy "$WAL_SRC" "$REMOTE/wal" \
                    --checksum --transfers 4 --checkers 8 2>&1); then
            rclone delete "$REMOTE/wal" --min-age "${WAL_KEEP}d" >/dev/null 2>&1 || true
            log "wal copied, retention ${WAL_KEEP}d applied"
        else
            show "$out"
            log "WARN: wal copy failed. Point-in-time recovery is at risk until this recovers."
        fi

        # The base backups are what that WAL replays onto. They leave the box already
        # encrypted by the dump job, so a bucket leak costs ciphertext; a base backup
        # that stays on the box is no backup at all, since the box is where the
        # failure is.
        if [ -d "$SRC/base" ]; then
            if out=$(rclone copy "$SRC/base" "$REMOTE/base" \
                        --transfers 2 --checkers 4 2>&1); then
                rclone delete "$REMOTE/base" --min-age "${BASE_KEEP}d" >/dev/null 2>&1 || true
                log "base backups copied, retention ${BASE_KEEP}d applied"
            else
                show "$out"
                log "WARN: base copy failed. Without a base backup the WAL archive restores nothing."
            fi
        fi

        # Members' files. A dump alone restores a site with no pictures on it, and on
        # this box the volume rather than the database is what holds them.
        #
        # copy, never sync: the one failure of a synced source is the volume that was
        # not mounted, and that mistake should cost a cycle rather than the bucket. An
        # empty source is said out loud for the same reason, because a container that
        # came up without its volume would otherwise report a healthy run that copied
        # nothing, which is indistinguishable from a site nobody has posted to.
        if [ -n "$MEDIA_REMOTE" ]; then
            if [ -z "$(ls -A "$MEDIA_SRC" 2>/dev/null)" ]; then
                log "WARN: $MEDIA_SRC holds no files, so the media copy is skipped this cycle"
            elif out=$(rclone copy "$MEDIA_SRC" "$MEDIA_REMOTE" \
                          --transfers 4 --checkers 8 2>&1); then
                log "media copied to ${MEDIA_REMOTE}"
            else
                show "$out"
                log "WARN: media copy failed. The only copy of what members posted is on this box."
            fi
        fi

        [ -f "$SRC/LAST_OK" ] || log "WARN: no LAST_OK marker, so the dump job has not succeeded yet"
    fi

    sleep "$INTERVAL"
done
