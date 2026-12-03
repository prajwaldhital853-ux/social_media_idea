#!/bin/sh
# Nightly encrypted database dump, run inside the dbdump container.
#
# The file is encrypted before it ever leaves the box, because it holds every user's
# personal data and it is being handed to a third-party storage bucket. The
# encryption password is NOT in that bucket: losing both is meant to be impossible,
# which also means losing this password loses the backup. Write it down somewhere
# that is not this server.
set -eu

INTERVAL="${BACKUP_INTERVAL:-86400}"
KEEP_DAYS="${BACKUP_RETENTION_DAYS:-30}"
DEST="${BACKUP_DIR:-/backups}"
# A base backup is the thing WAL segments replay onto. Without one, "restore to any
# moment" is not a claim anyone can keep, so weekly is the default and the WAL copy
# kept off-box (8 days) is chosen to reach further back than that.
BASE_every="${BASE_BACKUP_INTERVAL:-604800}"
BASE_KEEP="${BASE_BACKUP_KEEP:-2}"
PGHOST="${POSTGRES_HOST:-postgres}"
PGPORT="${POSTGRES_PORT:-5432}"
export PGHOST PGPORT PGDATABASE="$POSTGRES_DB" PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD"

stamp() { date -u +%Y%m%d-%H%M%S; }
log() { echo "[exposing-backup $(stamp)] $*"; }

dump_once() {
    tmp="$DEST/.in-flight.dump"
    out="$DEST/exposing-$(stamp).dump.enc"

    # -Fc rather than plain SQL: pg_restore can pick objects, rebuild into a
    # different database, and compress on its own, which is what makes the
    # quarterly restore test on a second server a real test.
    pg_dump --format=custom --compress=0 --no-owner --no-privileges > "$tmp"

    [ -s "$tmp" ] || { log "refused: pg_dump produced an empty file"; rm -f "$tmp"; return 1; }

    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
        -pass "env:BACKUP_PASSWORD" -in "$tmp" -out "$out"
    rm -f "$tmp"
    openssl dgst -sha256 "$out" | awk '{print $2}' > "$out.sha256"

    chmod 600 "$out" "$out.sha256"
    log "wrote $(basename "$out") ($(wc -c < "$out") bytes)"
}

base_due() {
    # -mmin matches files younger than the window, so an empty result is the signal
    # that a base backup is overdue.
    [ -z "$(find "$DEST/base" -maxdepth 1 -name 'exposing-base-*' \
        -mmin "-$((BASE_every / 60))" 2>/dev/null | head -1)" ]
}

base_once() {
    mkdir -p "$DEST/base"
    out="$DEST/base/exposing-base-$(stamp)"
    tmp="$DEST/base/.in-flight"
    rm -rf "$tmp"

    # -Xs streams the WAL the backup itself needs, so a restore can reach the
    # checkpoint even if a segment has not been archived yet. -Ft -z because the
    # media blobs live in this database, and a directory-format base backup of a
    # multi-gigabyte cluster is what fills a 100 GB volume.
    if ! pg_basebackup -D "$tmp" -Ft -z -Xs -c fast; then
        rc=$?
        rm -rf "$tmp"
        log "WARN: pg_basebackup failed (exit $rc); no base backup taken this run"
        return "$rc"
    fi

    mkdir -p "$out"
    # The same cipher as the dumps, because a base backup is the most sensitive
    # artifact this box produces: it is the entire cluster, every table, byte for
    # byte, and it is being handed to somebody else's bucket.
    for part in "$tmp"/*.tar.gz; do
        name=$(basename "$part" .tar.gz)
        if ! openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
            -pass "env:BACKUP_PASSWORD" -in "$part" -out "$out/$name.tar.gz.enc"; then
            rc=$?
            rm -rf "$tmp" "$out"
            log "WARN: encryption of $name failed (exit $rc); base backup discarded"
            return "$rc"
        fi
        rm -f "$part"
        openssl dgst -sha256 "$out/$name.tar.gz.enc" | awk '{print $2}' > "$out/$name.tar.gz.enc.sha256"
    done
    chmod -R go-rwx "$out"
    log "base backup at $out ($(du -sh "$out" 2>/dev/null | cut -f1))"
}

prune() {
    # Local copies are only a staging area for the bucket; the retention that
    # matters is the one the agreement states, thirty days of daily dumps.
    find "$DEST" -maxdepth 1 -name 'exposing-*.dump.enc*' -mtime "+${KEEP_DAYS}" -delete 2>/dev/null || true
    # Base backups are kept by count, oldest first, because they are the large ones.
    ls -1dt "$DEST"/base/exposing-base-* 2>/dev/null | tail -n "+$((BASE_KEEP + 1))" | while read -r old; do
        rm -rf "$old"
    done
}

[ -n "${BACKUP_PASSWORD:-}" ] || { log "FATAL: BACKUP_PASSWORD is unset, so nothing can be encrypted"; exit 1; }
mkdir -p "$DEST"

log "every ${INTERVAL}s, keeping ${KEEP_DAYS} days, into ${DEST}"
while :; do
    if dump_once; then
        # A failed base backup must not mark the whole run as good: the dump alone
        # still deserves its LAST_OK, so the base job only logs a warning.
        if base_due; then
            base_once || true
        fi
        prune
        date -u +%Y%m%d-%H%M%S > "$DEST/LAST_OK"
        rm -f "$DEST/LAST_FAIL"
        rc=0
    else
        rc=$?
        date -u +%Y%m%d-%H%M%S > "$DEST/LAST_FAIL"
        # Nothing reports this yet. The spam desk already has an alert row for a
        # stale backup and no code feeds it, so wiring LAST_FAIL into it is the
        # piece that has to be built before anyone can claim a failed backup is
        # noticed.
        log "backup FAILED (exit $rc); LAST_FAIL written"
    fi
    sleep "$INTERVAL"
done
