#!/bin/sh
# Push the encrypted dumps and the archived WAL segments to object storage, and sync
# the members' media bucket into its dedicated backup bucket.
#
# copy, never sync, for the database set: `rclone sync` deletes whatever the
# destination holds that the source does not, so one mis-mounted volume would erase
# the off-box backup set. Age-based deletion here is explicit and narrow. The media
# set is the one deliberate sync, and its guard is a different one, written where
# push_media is defined.
set -eu

# Backblaze B2 is the primary because it is the bucket that has always existed: the
# off-box set lives in exposing-backups-2026. A second remote under a second provider
# can be named in EXPOSING_OFFSITE_REMOTE_2, and the same set is written there too,
# so a bad day at one company leaves the other holding every file.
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
DUMP_KEEP="${BACKUP_RETENTION_DAYS:-30}"
# Point-in-time recovery only has to reach seven days back, so WAL is kept one day
# past that and no further. Segments are 16 MB each and a busy day can make hundreds.
WAL_KEEP="${WAL_RETENTION_DAYS:-8}"
# The physical base backup is what that WAL replays onto, so it outlives the segments
# around it rather than being pruned first.
BASE_KEEP="${BASE_RETENTION_DAYS:-30}"

# WAL leaves the box as the packed copy rather than as the volume. An archived segment is
# raw Postgres, so it carries every row that changed inside its window: member emails,
# direct messages and payment references would otherwise sit in the plain in the same
# bucket whose dumps are ciphertext, readable by anything that can read one object, which
# is what a leaked bucket-scoped key is. walpack.sh turns each segment into an encrypted
# tar and this container ships those.
#
# It goes to the same prefix the raw segments used, not a new one, for two reasons. A
# remote on this bucket's S3-compatible endpoint refuses to address a prefix the bucket has
# never held, and HeadObject on this key answers 403, so a fresh directory is not free
# here. And the two kinds of object are named apart by their suffix, which is what lets
# retiring the plaintext set stay one enumerated delete instead of a guess.
WAL_PACKED="${WAL_PACK_DIR:-/backups/walenc}"
# Members' media. Since the R2 cutover of 2026-12-03 the bytes live in Cloudflare's
# bucket, not on this box, so the mirror reads that bucket rather than a volume.
# EXPOSING_MEDIA_SOURCE names it in the same remote:bucket form the off-site remote
# uses (r2media, the read-only job token), and EXPOSING_MEDIA_REMOTE names the
# dedicated B2 media bucket it is synced into (b2media, the job key that cannot
# hard-delete). Either one blank means "no media mirror": a database-only box keeps
# running instead of failing on a source that is not set.
MEDIA_SOURCE="${EXPOSING_MEDIA_SOURCE:-}"
MEDIA_REMOTE="${EXPOSING_MEDIA_REMOTE:-}"
# The mirror rides this loop behind its own stamp file, but unlike the database set
# its clock is a wall-clock slot, not an interval: the spec's fixed nightly moment,
# 01:00 Nepal time, which is 19:15 UTC and stays 19:15 UTC because Nepal has no
# daylight saving. 69300 is 19h15m in seconds past midnight UTC.
MEDIA_SLOT_UTC=$((19 * 3600 + 15 * 60))
MEDIA_STAMP="${SRC}/.media_last_run"
# Quorlyn's Healthchecks monitor for this mirror: /start opens a run, a plain POST
# carrying the R2 and B2 counts and sizes closes it green, and /<exit-code> marks the
# run failed, which is what raises the alert. Blank turns every ping off. The URL is
# typed into .env and lives nowhere in the repo: it is not a secret credential, but it
# is not for public channels either. The job image ships busybox wget and no curl, so
# the pings are wget, with --post-data carrying the body.
MEDIA_HEARTBEAT_URL="${MEDIA_HEARTBEAT_URL:-}"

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

# The second copy rides the same loop, the same intervals and the same retention as
# the primary, so both buckets hold the same set and a restore is written against one
# shape, not two. Unlike the primary, a missing key here is a warning and not a
# refusal: a box backing up to one bucket must keep doing that while its owner sorts
# the second one out.
SECONDARY="${EXPOSING_OFFSITE_REMOTE_2:-}"
if [ -n "$SECONDARY" ]; then
    case "${SECONDARY%%:*}" in
        r2) SEC_KEYS_SET="${RCLONE_CONFIG_R2_ACCESS_KEY_ID:-}" ;;
        b2) SEC_KEYS_SET="${RCLONE_CONFIG_B2_ACCESS_KEY_ID:-}" ;;
        *)  SEC_KEYS_SET="" ;;
    esac
    if [ -z "$SEC_KEYS_SET" ]; then
        log "WARN: EXPOSING_OFFSITE_REMOTE_2 is ${SECONDARY} but the ${SECONDARY%%:*} remote has no keys, so the second copy is off"
        SECONDARY=""
    fi
fi

# The media mirror gets the same once-at-startup key check as the second copy: both
# remotes must hold their keys, or the mirror is said to be off in plain words rather
# than discovered nightly as a failing sync that pings the monitor into an alert
# storm. Skipping the pass leaves the monitor silent, and a silent monitor is exactly
# what Healthchecks' grace period turns into its own alert.
if [ -n "$MEDIA_SOURCE" ] && [ -n "$MEDIA_REMOTE" ]; then
    if [ -z "${RCLONE_CONFIG_R2MEDIA_ACCESS_KEY_ID:-}" ] || [ -z "${RCLONE_CONFIG_B2MEDIA_KEY:-}" ]; then
        log "WARN: the media mirror is configured (${MEDIA_SOURCE} -> ${MEDIA_REMOTE}) but the r2media or b2media keys are unset, so the mirror stays off"
        MEDIA_SOURCE=""
        MEDIA_REMOTE=""
    fi
fi

log "pushing ${SRC} and ${WAL_PACKED} to ${REMOTE} every ${INTERVAL}s"
[ -n "$SECONDARY" ] && log "the same set also goes to ${SECONDARY}"
if [ -n "$MEDIA_SOURCE" ] && [ -n "$MEDIA_REMOTE" ]; then
    log "syncing media ${MEDIA_SOURCE} -> ${MEDIA_REMOTE} at the fixed $(printf '%02d:%02d' $((MEDIA_SLOT_UTC / 3600)) $((MEDIA_SLOT_UTC % 3600 / 60))) UTC slot"
else
    log "EXPOSING_MEDIA_SOURCE or EXPOSING_MEDIA_REMOTE is unset: the media mirror is off"
fi

# One full pass of the copy half of the job against one remote: the dumps with their
# digests, the packed WAL and the base backups, each with its own retention. Written
# once and called once per remote, so a second copy is the same rules rather than a
# second script that can drift.
push_set() {
    dst="$1"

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
# --checksum is left off for the same reason it was kept off the WAL: it is a read, and a
# packed segment only reaches its final name once tar, gzip and openssl have all exited 0,
# which is the same guarantee in a form this bucket's endpoint can actually pay for.
    if out=$(rclone copy "$SRC" "$dst/db" \
                --include "exposing-*.dump.enc" --include "exposing-*.dump.enc.sha256" \
                --ignore-existing --no-update-modtime \
                --transfers 4 --checkers 8 2>&1); then
        if out=$(rclone delete "$dst/db" --min-age "${DUMP_KEEP}d" \
                --include "exposing-*.dump.enc*" -v 2>&1); then
            log "dumps copied to ${dst}, retention ${DUMP_KEEP}d applied ($(printf '%s\n' "$out" | awk '/: Deleted$/{c++} END{print c+0}') aged object(s) removed)"
        else
            show "$out"
            log "WARN: dump retention delete failed for ${dst}; aged dumps stay until a pass succeeds"
        fi
    else
        show "$out"
        log "WARN: dump copy failed for ${dst}"
    fi

    # A half-copied WAL set is worse than none: restoring to a chosen moment
    # needs an unbroken run of segments. The empty stage is said out loud once per
    # cycle, outside this pass, because the check is about the staging volume and
    # would otherwise be repeated once per remote.
    if [ "$WAL_STAGE_EMPTY" = 0 ]; then
        if out=$(rclone copy "$WAL_PACKED" "$dst/wal" \
                    --ignore-existing --no-update-modtime \
                    --transfers 4 --checkers 8 2>&1); then
            if out=$(rclone delete "$dst/wal" --min-age "${WAL_KEEP}d" \
                    --include "*.tar.gz.enc*" -v 2>&1); then
                log "wal copied to ${dst}, retention ${WAL_KEEP}d applied ($(printf '%s\n' "$out" | awk '/: Deleted$/{c++} END{print c+0}') aged object(s) removed)"
            else
                show "$out"
                log "WARN: wal retention delete failed for ${dst}; aged packs stay until a pass succeeds"
            fi
        else
            show "$out"
            log "WARN: wal copy failed for ${dst}. Point-in-time recovery is at risk until this recovers."
        fi
    fi

    # The base backups are what that WAL replays onto. They leave the box already
    # encrypted by the dump job, so a bucket leak costs ciphertext; a base backup
    # that stays on the box is no backup at all, since the box is where the
    # failure is.
    if [ -d "$SRC/base" ]; then
        if out=$(rclone copy "$SRC/base" "$dst/base" \
                    --ignore-existing --no-update-modtime \
                    --transfers 2 --checkers 4 2>&1); then
            if out=$(rclone delete "$dst/base" --min-age "${BASE_KEEP}d" -v 2>&1); then
                log "base backups copied to ${dst}, retention ${BASE_KEEP}d applied ($(printf '%s\n' "$out" | awk '/: Deleted$/{c++} END{print c+0}') aged object(s) removed)"
            else
                show "$out"
                log "WARN: base retention delete failed for ${dst}; aged base backups stay until a pass succeeds"
            fi
        else
            show "$out"
            log "WARN: base copy failed for ${dst}. Without a base backup the WAL archive restores nothing."
        fi
    fi
}

# The media mirror, one pass from the live R2 bucket into its dedicated B2 bucket's
# root. This is the one sync in the script, and it is safe for two reasons the copy
# above does not enjoy. The destination is a bucket of its own, never shared with the
# database set, so a bad pass cannot reach anything else. And the job key held for it
# has no deleteFiles: a file removed or replaced at the source makes rclone hide the
# destination copy rather than erase it, hiding is reversible, and the bucket's
# 90-day keep-prior-versions lifecycle is what expires hidden versions server-side
# long after this job has forgotten them. --max-delete 200 caps how much one confused
# pass (a mis-mounted source, an empty listing) can hide at once.
push_media() {
    dst="$1"
    if [ "$dst" = "$MEDIA_SOURCE" ]; then
        log "media sync skipped for ${dst}: that remote is the live bucket"
        return 0
    fi
    if out=$(rclone sync "$MEDIA_SOURCE" "$dst" \
                --max-delete 200 \
                --transfers 4 --checkers 8 2>&1); then
        log "media synced to ${dst} ($(printf '%s\n' "$out" | awk '/: Deleted$/{c++} END{print c+0}') version(s) hidden, $(printf '%s\n' "$out" | awk '/: Copied/{c++} END{print c+0}') new, $(printf '%s\n' "$out" | awk '/: Updated/{c++} END{print c+0}') updated)"
    else
        show "$out"
        log "WARN: media sync failed for ${dst}. The live bucket is still the only copy."
        return 1
    fi
}

while :; do
    # The probe asks the bucket, never the bare remote. A bucket-scoped key is the
    # right grant for a backup box, and it refuses ListBuckets: `rclone lsd b2:`
    # answers "not entitled" on a healthy bucket, which would read as the storage
    # being down and skip every copy forever.
    if ! out=$(rclone lsd "$REMOTE" 2>&1); then
        show "$out"
        log "WARN: the storage remote is unreachable; retrying next cycle"
    else
        # The packed-WAL stage is read once per cycle, not once per remote: a run with
        # nothing finished to ship says so once.
        WAL_STAGE_EMPTY=0
        if [ -z "$(ls -A "$WAL_PACKED" 2>/dev/null)" ]; then
            WAL_STAGE_EMPTY=1
            log "WARN: ${WAL_PACKED} holds no packed segments, so no WAL left this box this cycle. walpack is not running, or /wal is not mounted."
        fi

        push_set "$REMOTE"

        # The second copy is a full pass against another bucket at another provider,
        # probed on its own: a bad day at the second company costs a warning and
        # never the primary's cycle.
        if [ -n "$SECONDARY" ]; then
            if out=$(rclone lsd "$SECONDARY" 2>&1); then
                push_set "$SECONDARY"
            else
                show "$out"
                log "WARN: the second remote is unreachable; the first copy is unaffected"
            fi
        fi

        # Members' media, synced into its dedicated bucket at the fixed nightly slot.
        # A dump alone restores a site with no pictures on it, and since the cutover
        # the pictures live in R2, so the sync's failure costs a warning while the
        # live bucket still holds every byte. The stamp holds the epoch of the last
        # success and the slot test compares it against today's 19:15 UTC boundary:
        # a run happens only once the boundary has passed and the stamp is still
        # older than it, so the job lands at 01:00 Nepal time whatever time the box
        # rebooted, and a pass that failed is retried on the next 900 s cycle.
        if [ -n "$MEDIA_SOURCE" ] && [ -n "$MEDIA_REMOTE" ]; then
            now=$(date +%s)
            slot=$(( now / 86400 * 86400 + MEDIA_SLOT_UTC ))
            # `|| echo 0` is load-bearing, not decoration: a bare `last=$(cat missing)`
            # inherits cat's exit status under set -eu, and the loop would die here on
            # every cycle before the mirror ever ran, restarting without a word.
            last=$(cat "$MEDIA_STAMP" 2>/dev/null || echo 0)
            case "$last" in ''|*[!0-9]*) last=0 ;; esac
            if [ "$now" -ge "$slot" ] && [ "$last" -lt "$slot" ]; then
                # The heartbeat wraps the pass itself, whatever the pass does: /start
                # opens it, a plain POST with the R2 and B2 sizes closes it green, and
                # /<exit-code> marks it failed. Every ping is a POST, because the check
                # is set to accept POST only: a browser GET on this URL would otherwise
                # count as a run. A ping that cannot leave never fails the pass, and a
                # blank URL disables all three.
                if [ -n "$MEDIA_HEARTBEAT_URL" ]; then
                    wget -q -T 10 -O /dev/null --post-data "start" "$MEDIA_HEARTBEAT_URL/start" 2>/dev/null \
                        || log "media heartbeat: the start ping failed; the run continues"
                fi
                if push_media "$MEDIA_REMOTE"; then
                    # The stamp carries the epoch, not a bare touch: an empty file reads
                    # back as 0 below, which would run the mirror on every cycle.
                    date +%s > "$MEDIA_STAMP" 2>/dev/null || true
                    if [ -n "$MEDIA_HEARTBEAT_URL" ]; then
                        r2stats=$(rclone size "$MEDIA_SOURCE" --json 2>/dev/null || true)
                        b2stats=$(rclone size "$MEDIA_REMOTE" --json 2>/dev/null || true)
                        if wget -q -T 10 -O /dev/null \
                                --post-data "r2=$r2stats b2=$b2stats" \
                                "$MEDIA_HEARTBEAT_URL" 2>/dev/null; then
                            log "media heartbeat: success pinged r2=$r2stats b2=$b2stats"
                        else
                            log "WARN: media heartbeat: the success ping failed"
                        fi
                    fi
                else
                    media_rc=$?
                    if [ -n "$MEDIA_HEARTBEAT_URL" ]; then
                        if wget -q -T 10 -O /dev/null --post-data "rc=$media_rc" "$MEDIA_HEARTBEAT_URL/$media_rc" 2>/dev/null; then
                            log "media heartbeat: failure pinged with exit code ${media_rc}"
                        else
                            log "WARN: media heartbeat: the failure ping failed too"
                        fi
                    fi
                fi
            fi
        fi

        [ -f "$SRC/LAST_OK" ] || log "WARN: no LAST_OK marker, so the dump job has not succeeded yet"
    fi

    sleep "$INTERVAL"
done
