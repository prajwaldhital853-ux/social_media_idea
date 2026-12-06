#!/bin/sh
# Encrypt each archived WAL segment into its own tar, so the off-box copy of the
# point-in-time recovery set carries ciphertext instead of the database's whole write
# history.
#
# Why this file exists at all: the dumps leave the box as ciphertext and the base backups
# too, but an archived WAL segment is raw Postgres. A segment contains every row change in
# the window it covers, so the bucket that is supposed to hold the safest copy of the data
# ends up holding member emails, direct messages and payment references in the plain, and a
# single leaked bucket-scoped key reads them all.
#
# Why the image is the backup one and not the rclone one: rclone's image carries no
# openssl, and rclone's own crypt layer cannot be used here. Its base remote is the
# S3-compatible endpoint for this bucket, and that shim refuses to address a prefix the
# bucket has never held ("is a file not a directory"), while HeadObject on this key answers
# 403. So encryption happens where the tool exists and rclone is left doing the one thing it
# already does reliably on this box: copying finished files.
#
# Why one tar per segment instead of encrypting the bytes: the 24-hex name is not a label,
# it is the key Postgres asks restore_command for, and openssl stores no filename anywhere.
# Tarring first means a restore gets the name back by unpacking rather than by a sidecar
# list that would itself have to survive. The compression is along for the ride; WAL packs
# about four to one.
#
# Runs beside sync.sh rather than inside it, and beside backup.sh rather than inside it:
# backup.sh sleeps a day because the agreement asks for a daily dump, while a WAL that is
# encrypted once a day is a day of writes with no off-box copy at all.
set -eu

WAL_SRC="${WAL_DIR:-/wal}"
STAGE="${WAL_PACK_DIR:-/backups/walenc}"
# A segment that appeared this minute may still be mid-copy: archive_command is a plain
# cp, so the destination exists before it is complete. Packing a truncated segment writes
# a ciphertext object that replays as a corrupt one, which is the worst possible shape for
# the file whose only job is to be trustworthy.
AFTER="${WAL_PACK_AFTER_MIN:-5}"
KEEP="${WAL_RETENTION_DAYS:-8}"
INTERVAL="${WAL_PACK_INTERVAL:-900}"

stamp() { date -u +%Y%m%d-%H%M%S; }
log() { echo "[exposing-walpack $(stamp)] $*"; }

[ -d "$WAL_SRC" ] || { log "FATAL: $WAL_SRC is not a directory. The wal volume is not mounted, so there is nothing to pack."; exit 1; }
[ -n "${BACKUP_PASSWORD:-}" ] || { log "FATAL: BACKUP_PASSWORD is unset, so nothing can be encrypted. The same key the dumps use."; exit 1; }
mkdir -p "$STAGE"

log "packing $WAL_SRC into $STAGE every ${INTERVAL}s, settling ${AFTER}min, keeping ${KEEP}d"

while :; do
    packed=0
    skipped=0
    # The glob deliberately skips dotfiles, which is how /wal/.pause stays out of the set:
    # it is a control flag, not a segment, and packing it would make a restore ask for it.
    for f in "$WAL_SRC"/*; do
        [ -f "$f" ] || continue
        name=$(basename "$f")
        out="$STAGE/$name.tar.gz.enc"
        [ -f "$out" ] && continue
        # Empty result means the file is younger than the window. -mmin +N reads as
        # "older than N minutes", so a segment is only packed once it has settled.
        [ -n "$(find "$f" -maxdepth 0 -mmin +"$AFTER" 2>/dev/null)" ] || { skipped=$((skipped + 1)); continue; }
        tmp="$out.part"
        if tar -C "$WAL_SRC" -cf - "$name" 2>/dev/null | gzip | openssl enc -aes-256-cbc \
                -pbkdf2 -iter 200000 -salt -pass "env:BACKUP_PASSWORD" -out "$tmp"; then
            mv "$tmp" "$out"
            openssl dgst -sha256 "$out" | awk '{print $2}' > "$out.sha256"
            chmod 600 "$out" "$out.sha256"
            packed=$((packed + 1))
        else
            # A half-written object would be uploaded on the next cycle and looked like a
            # finished one, because every name here is written once and never rewritten.
            rm -f "$tmp"
            log "WARN: packing $name failed; retried next cycle"
        fi
    done

    # The stage is pruned on the same clock as the bucket, so a restore point cannot exist
    # on one side and have quietly aged out of the other.
    find "$STAGE" -maxdepth 1 -name '*.tar.gz.enc' -mtime +"$KEEP" -delete 2>/dev/null || true
    find "$STAGE" -maxdepth 1 -name '*.tar.gz.enc.sha256' -mtime +"$KEEP" -delete 2>/dev/null || true

    if [ "$packed" -gt 0 ]; then
        log "packed $packed segment(s)"
    elif [ "$skipped" -gt 0 ]; then
        log "$skipped segment(s) still settling, nothing new packed"
    else
        log "no new segments to pack"
    fi

    sleep "$INTERVAL"
done
