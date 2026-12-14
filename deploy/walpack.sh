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
# How long the raw segment itself stays on this disk once its ciphertext twin exists.
RAW_KEEP="${WAL_RAW_KEEP_HOURS:-26}"
# How long the packed segment stays in the stage. The stage is a shuttle, not an archive:
# sync.sh ships it every 900 seconds, so this only has to outlive the raw window below.
# It must age out well before the bucket's own retention, because the bucket's delete
# removes a pack once it crosses WAL_KEEP days — and if the stage still held that pack,
# the very next copy would put it straight back, an endless delete and re-upload loop
# that makes the off-box window meaningless and spends a thousand API calls a cycle.
STAGE_KEEP="${WAL_STAGE_KEEP_HOURS:-48}"

stamp() { date -u +%Y%m%d-%H%M%S; }
log() { echo "[exposing-walpack $(stamp)] $*"; }

[ -d "$WAL_SRC" ] || { log "FATAL: $WAL_SRC is not a directory. The wal volume is not mounted, so there is nothing to pack."; exit 1; }
[ -n "${BACKUP_PASSWORD:-}" ] || { log "FATAL: BACKUP_PASSWORD is unset, so nothing can be encrypted. The same key the dumps use."; exit 1; }
mkdir -p "$STAGE"

log "packing $WAL_SRC into $STAGE every ${INTERVAL}s, settling ${AFTER}min, stage kept ${STAGE_KEEP}h, bucket keeps ${KEEP}d, raw kept ${RAW_KEEP}h"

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

    # The stage ages out on the shuttle clock above, not the bucket's: a pack the
    # shipper has had two days to move is not coming back, and holding it longer is
    # exactly what lets a bucket-side delete be undone by the next copy.
    aged=$(find "$STAGE" -maxdepth 1 -name '*.tar.gz.enc*' -mmin +"$((STAGE_KEEP * 60))" 2>/dev/null | wc -l)
    if [ "$aged" -gt 0 ]; then
        find "$STAGE" -maxdepth 1 -name '*.tar.gz.enc*' -mmin +"$((STAGE_KEEP * 60))" -delete 2>/dev/null || true
        log "pruned $aged aged pack file(s) from $STAGE (older than ${STAGE_KEEP}h)"
    fi

    # The raw archive is the copy this chain never pruned. The stage ages out and the bucket
    # ages out, while /wal only grows: measured at 5.4 GB and 349 segments 28 hours after
    # this box started archiving, which is about 4.6 GB a day against 66 GB of free disk.
    # A full disk here does not slow the site down, it stops Postgres, so the backup chain
    # would have been the thing that caused the outage.
    #
    # A segment is only removed once its ciphertext twin is sitting in the stage, because
    # that twin is what leaves the box. The newest day of raw WAL stays as a local copy for
    # the restore procedure in restore.sh, and because Postgres never reads this directory
    # after archiving, dropping it costs the running database nothing.
    gone=0
    orphan=0
    for f in "$WAL_SRC"/*; do
        [ -f "$f" ] || continue
        [ -n "$(find "$f" -maxdepth 0 -mmin "+$((RAW_KEEP * 60))" 2>/dev/null)" ] || continue
        if [ -f "$STAGE/$(basename "$f").tar.gz.enc" ]; then
            if rm -f "$f"; then
                gone=$((gone + 1))
            fi
        else
            # No twin means packing never succeeded for this one, so it stays and says so.
            orphan=$((orphan + 1))
        fi
    done
    if [ "$orphan" -gt 0 ]; then
        log "WARN: $orphan old segment(s) in $WAL_SRC have no packed twin. They are kept, and the raw archive will not shrink until packing works."
    fi

    if [ "$packed" -gt 0 ]; then
        log "packed $packed segment(s)"
    elif [ "$skipped" -gt 0 ]; then
        log "$skipped segment(s) still settling, nothing new packed"
    else
        log "no new segments to pack"
    fi
    if [ "$gone" -gt 0 ]; then
        log "dropped $gone raw segment(s) older than ${RAW_KEEP}h, their ciphertext is in $STAGE"
    fi

    sleep "$INTERVAL"
done
