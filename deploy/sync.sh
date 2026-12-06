#!/bin/sh
# Push the encrypted dumps and the archived WAL segments to object storage.
#
# copy, never sync: `rclone sync` deletes whatever the destination holds that the
# source does not, so one mis-mounted volume would erase the off-box backup set.
# Age-based deletion here is explicit and narrow.
set -eu

# Backblaze B2 is the default because it is the bucket that exists: the off-box set
# lives in exposing-backups-2026. R2 has no backups bucket, only the public media one.
REMOTE="${EXPOSING_OFFSITE_REMOTE:-b2:exposing-backups-2026}"
# Its own interval, and deliberately not BACKUP_INTERVAL. The agreement states daily
# dumps, so the dump job sleeps a day, but a WAL copy that also runs once a day means
# the off-box set can be a day behind the box it is supposed to protect: losing the box
# overnight then loses every write since yesterday's copy, which is the whole thing
# point-in-time recovery was built for. Fifteen minutes bounds that loss, and rclone
# re-lists rather than re-uploads what is already there, so an idle cycle costs a couple
# of API calls and no traffic.
INTERVAL="${OFFSITE_INTERVAL:-900}"
SRC="${BACKUP_DIR:-/backups}"
WAL_SRC="${WAL_DIR:-/wal}"
DUMP_KEEP="${BACKUP_RETENTION_DAYS:-30}"
# Point-in-time recovery only has to reach seven days back, so WAL is kept one day
# past that and no further. Segments are 16 MB each and a busy day can make hundreds.
WAL_KEEP="${WAL_RETENTION_DAYS:-8}"
# The physical base backup is what that WAL replays onto, so it outlives the segments
# around it rather than being pruned first.
BASE_KEEP="${BASE_RETENTION_DAYS:-30}"

# WAL is the half of the off-box set that used to leave the box as plaintext. The dumps
# are ciphertext because the dump job encrypts before writing, but an archived segment is
# raw Postgres: every row that ever changed, member emails and payment references
# included, is readable by anything that can read the bucket, and a bucket-scoped key is
# exactly that. So a rclone crypt remote is layered over whichever bucket was chosen and
# the segments go through it. Filename encryption stays on, which also stops the segment
# list itself from being a publishable timeline of the database.
#
# It writes to its own prefix rather than into wal/. The ordering law for a backup change
# is that the new copy is proven before the old one is removed, and the two only stay
# separable, and the old set only safely deletable in one command, if they never share a
# prefix. Blank password means "not configured yet" and keeps the old behaviour, loudly.
WAL_CRYPT_PASSWORD="${WAL_CRYPT_PASSWORD:-}"
if [ -n "$WAL_CRYPT_PASSWORD" ]; then
    export RCLONE_CONFIG_WALCRYPT_TYPE=crypt
    export RCLONE_CONFIG_WALCRYPT_REMOTE="${REMOTE}/walenc"
    export RCLONE_CONFIG_WALCRYPT_PASSWORD="$WAL_CRYPT_PASSWORD"
    export RCLONE_CONFIG_WALCRYPT_FILENAME_ENCRYPTION=standard
    WAL_DEST="walcrypt:/"
else
    WAL_DEST="${REMOTE}/wal"
fi
# Members' files. Empty means "not asked for", which is how a box with no bucket for
# them keeps running its database backups instead of failing on a remote that is not set.
MEDIA_REMOTE="${EXPOSING_MEDIA_REMOTE:-}"
MEDIA_SRC="${MEDIA_DIR:-/media}"

stamp() { date -u +%Y%m%d-%H%M%S; }
log() { echo "[exposing-offsite $(stamp)] $*"; }

show() { printf '%s\n' "${1:-}" | grep -v '^$' | tail -4 || true; }

# Which remote the copies below actually use: "b2" for b2:bucket, "r2" for r2:bucket,
# upper-cased the way docker-compose.yml writes the environment rows for it.
REMOTE_TAG="${REMOTE%%:*}"
REMOTE_UP=$(printf '%s' "$REMOTE_TAG" | tr 'a-z' 'A-Z')

# rclone builds a remote out of RCLONE_CONFIG_<NAME>_* rows and fails noisily only
# when a command runs, so a compose file that names a remote nobody configured would
# otherwise spend every cycle logging "unreachable" next to keys that were simply
# never typed. Say which one is missing instead.
case "$REMOTE_TAG" in
    r2) KEYS_SET="${RCLONE_CONFIG_R2_ACCESS_KEY_ID:-}" ;;
    b2) KEYS_SET="${RCLONE_CONFIG_B2_ACCESS_KEY_ID:-}" ;;
    *)  KEYS_SET="" ;;
esac
if [ -z "$KEYS_SET" ]; then
    log "FATAL: EXPOSING_OFFSITE_REMOTE is ${REMOTE} but RCLONE_CONFIG_${REMOTE_UP}_ACCESS_KEY_ID is unset."
    log "FATAL: nothing leaves this box. Fill in the ${REMOTE_TAG} keys in deploy/.env, or point the remote at a bucket that has keys."
    exit 1
fi

log "pushing ${SRC} and ${WAL_SRC} to ${REMOTE} every ${INTERVAL}s"
if [ -n "$WAL_CRYPT_PASSWORD" ]; then
    log "wal segments travel encrypted, into ${REMOTE}/walenc"
else
    log "WARN: WAL_CRYPT_PASSWORD is unset, so wal segments leave this box as plaintext. Every row a member ever changed is inside them."
fi
[ -n "$MEDIA_REMOTE" ] && log "pushing ${MEDIA_SRC} to ${MEDIA_REMOTE}" || log "EXPOSING_MEDIA_REMOTE is unset: uploads stay on this box only"

while :; do
    # The probe asks the bucket, never the bare remote. A bucket-scoped key is the
    # right grant for a backup box, and it refuses ListBuckets: `rclone lsd b2:`
    # answers "not entitled" on a healthy bucket, which would read as the storage
    # being down and skip every copy forever.
    if ! out=$(rclone lsd "$REMOTE" 2>&1); then
        show "$out"
        log "WARN: the storage remote is unreachable; retrying next cycle"
    else
        # Dumps. The .sha256 sidecar travels with them so a restore can prove what
        # it fetched is the file that was written.
# Every copy below carries --ignore-existing and --no-update-modtime, and neither is
# decoration. Every name written here is stamped to the second and never rewritten, so
# an object the bucket already holds is finished, and re-matching it buys nothing.
# Without those two flags rclone stats and then re-copies each file in place just to
# carry the mtime over, which is a read (Class B) per file per cycle: four cycles an
# hour on a thirty-deep dump set spends the free monthly allowance in about a day, and
# Backblaze then refuses every download with "cap exceeded" - the off-box set is present
# and unreadable, which is the exact shape a backup takes when it stops being one.
#
# --checksum is left off for the same reason it was put on the WAL: it is a read, and a
# half-copied WAL is caught by the segment names being 16 MB complete files.
        if out=$(rclone copy "$SRC" "$REMOTE/db" \
                    --include "exposing-*.dump.enc" --include "exposing-*.dump.enc.sha256" \
                    --ignore-existing --no-update-modtime \
                    --transfers 4 --checkers 8 2>&1); then
            rclone delete "$REMOTE/db" --min-age "${DUMP_KEEP}d" \
                --include "exposing-*.dump.enc*" >/dev/null 2>&1 || true
            log "dumps copied, retention ${DUMP_KEEP}d applied"
        else
            show "$out"
            log "WARN: dump copy failed"
        fi

        # A half-copied WAL set is worse than none: restoring to a chosen moment
        # needs an unbroken run of segments.
        if out=$(rclone copy "$WAL_SRC" "$WAL_DEST" \
                    --ignore-existing --no-update-modtime \
                    --transfers 4 --checkers 8 2>&1); then
            rclone delete "$WAL_DEST" --min-age "${WAL_KEEP}d" >/dev/null 2>&1 || true
            log "wal copied to ${WAL_DEST}, retention ${WAL_KEEP}d applied"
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
                        --ignore-existing --no-update-modtime \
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
