#!/bin/sh
# Proof that the backups are real, and the way back in when you need one.
#
#   sh restore.sh                          verify the newest dump, end to end
#   sh restore.sh --file <path>            verify a specific .dump.enc
#   sh restore.sh --into exposing_drill    verify, then restore it into a scratch database
#   sh restore.sh --replace --into <db>    drop that scratch database first if it exists
#   sh restore.sh --pitr                   print the point-in-time procedure (runs nothing)
#
# Run it on the server from deploy/. Everything here happens inside the dbdump
# container, which is the one image on this box that has pg_restore, psql and the
# openssl command together.
#
# Why this file exists: a backup that has never been restored is a hope, not a
# backup. The encryption password can be wrong, the dump can be truncated, the bucket
# can hold nothing, and every one of those reads as green until the day you need the
# data. Run the verify mode on a schedule, not after an incident.
#
# What this file does not do: it reads the /backups staging volume, so a verify that
# passes only proves the copy on this box. The off-box copy is a separate claim, and
# the drill that proves it pulls the newest object out of the bucket first:
#
#   docker compose run --rm --entrypoint rclone offsite copy \
#       b2:exposing-backups-2026/db /backups
#   sh restore.sh
#
# The --entrypoint flag is not decoration: the offsite service ships with sync.sh as
# its entrypoint, so a bare `run offsite rclone ...` appends arguments to the sync
# loop instead of running the copy.
#
# Do that on a machine other than the one holding the volume, or on a day the volume
# is deleted, and you learn it then instead.

set -eu

cd "$(dirname "$0")"

TARGET_DB=""
SRC_FILE=""
REPLACE=0
PITR=0

need_value() {
    if [ $# -lt 2 ]; then
        echo "$1 needs a value" >&2
        exit 2
    fi
}

while [ $# -gt 0 ]; do
    case "$1" in
        --into) need_value "$@"; TARGET_DB="$2"; shift 2 ;;
        --file) need_value "$@"; SRC_FILE="$2"; shift 2 ;;
        --replace) REPLACE=1; shift ;;
        --pitr) PITR=1; shift ;;
        -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
done

env_get() {
    [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | tr -d "\"'" || true
}

LIVE_DB="$(env_get POSTGRES_DB)"
LIVE_USER="$(env_get POSTGRES_USER)"
[ -n "$LIVE_USER" ] || LIVE_USER=exposing

if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
else
    echo "neither 'docker compose' nor 'docker-compose' is on this box" >&2
    exit 1
fi

# One shell, inside the backup container, with the staging volume mounted at
# /backups and the WAL at /wal. `run` rather than `exec` because the service carries
# env_file, so the database credentials and the password arrive the same way the
# nightly job gets them. BACKUP_PASSWORD is repeated explicitly for the case where it
# was exported in the shell instead of being written into .env.
#
# The two export lines are what make the psql-side commands work at all. This image has
# a Postgres *client* and no server, so an unqualified createdb looks for a socket at
# /run/postgresql that was never there and fails with "Is the server running locally",
# and the password lives in the service environment as POSTGRES_PASSWORD while the
# client tools read PGPASSWORD. The values stay inside the container: they are expanded
# there, so no credential is ever typed onto the host command line.
in_container() {
    $COMPOSE run --rm --no-deps -T --entrypoint "" \
        --env "BACKUP_PASSWORD=${BACKUP_PASSWORD:-}" \
        dbdump /bin/sh -c "
            export PGHOST=\"\${POSTGRES_HOST:-postgres}\" PGPORT=\"\${POSTGRES_PORT:-5432}\"
            export PGDATABASE=\"\$POSTGRES_DB\" PGUSER=\"\$POSTGRES_USER\" PGPASSWORD=\"\$POSTGRES_PASSWORD\"
            $1"
}

if [ "$PITR" = "1" ]; then
    cat <<'EOF'
Point-in-time recovery, by hand, on purpose.

The nightly dump gets you back to the last run. Reaching a chosen minute needs the
physical base backup plus an unbroken run of archived WAL segments replayed onto it,
and the three things that go wrong here are silent: a segment missing from the
archive yields a database that opens and is quietly a day short, a recovery_target_time
given in local time lands twelve hours from where you meant, and the recovery never
stops by itself unless you tell it where. So the steps below are printed rather than
run, and you read each result before the next one.

  1. Save what is there now. If the cluster still opens, take a dump of it:
         docker compose exec -T postgres pg_dump -U exposing -Fc -f /backups/forensic.dump
     A restore that goes wrong is a second incident you did not need.

  2. Stop everything that writes. The API, the workers and Nginx, so no transaction
     arrives while the data directory is being rebuilt.
         docker compose stop api worker beat nginx

  3. Pick the pair you are restoring. The base backup must predate the target moment
     and the WAL must cover the whole distance between them with no gap:
         docker compose run --rm --no-deps -T --entrypoint "" dbdump ls -1t /backups/base
         docker compose run --rm --no-deps -T --entrypoint "" dbdump sh -c \
             'ls /wal | sort | tail -20; [ -f /wal/.pause ] && echo ARCHIVE PAUSED'
     If /wal/.pause exists, the segments between the pause and now are still inside
     Postgres and not in the archive. Copy them out of the running cluster first.

  4. Move the current data directory aside instead of deleting it, and give the
     volume a name you will recognise in a week:
         docker volume ls | grep exposing
         docker run --rm -v exposing_pgdata:/data -v exposing_restore:/out alpine \
             sh -c 'tar -C /data -cf /out/pgdata-before-restore.tar .'
     Only after that tar exists should /data be cleared.

  5. Unpack the base backup into the empty volume. Every part is encrypted with the
     same password as the dumps, and there are three of them:
         docker compose run --rm -T --entrypoint "" dbdump sh -c '
           for f in /backups/base/exposing-base-<STAMP>/*.enc; do
             openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
                 -in "$f" -out "/tmp/$(basename "${f%.enc}")"
           done'
     The tarball is the cluster root: extract base.tar.gz over the empty data
     directory, and pg_wal.tar.gz into its pg_wal subdirectory.
     Put backup_manifest at the top of that directory, which is where pg_basebackup
     left it, then read the tree before starting the database:
         pg_verifybackup /path/to/the/new/data/directory
     The manifest carries a checksum for every file in the cluster and nothing else can
     produce one. Skip this and a base backup that lost half its tarball in transit
     still starts, still answers queries, and is quietly missing rows.

  6. Tell Postgres where to fetch the rest and when to stop, by writing these into
     postgresql.auto.conf at the top of the data directory:
         restore_command = 'cp /wal/%f %p'
         recovery_target_time = '2026-12-01 09:15:00+00'
         recovery_target_action = 'promote'
     The timestamp is UTC. recovery_target_action=promote is what ends recovery and
     lets the box take writes again; without it the database sits in read-only
     recovery and reports nothing wrong.

     Then create the one file that makes any of the above be read at all:
         touch /path/to/the/new/data/directory/recovery.signal
     Since Postgres 12 the settings are only consulted when recovery.signal, or
     standby.signal, sits in the data directory. Without it the server does a plain crash
     recovery using the WAL already inside pg_wal, opens for writes at the moment the base
     backup was taken, and logs nothing unusual. That is the worst failure this document
     can carry: the box comes back answering queries, everyone believes the recovery
     finished, and every row written after the base backup is simply gone. Proven the hard
     way on 2026-12-06 against a Postgres 18 cluster: with the three settings above and no
     signal file, redo started and finished within 0.01s of the same LSN the base backup
     reported, and 341 archived segments were never opened.

     Off this box the segments are not segments: each one leaves as an encrypted tar under
     a .tar.gz.enc suffix in wal/, because raw WAL is the database's write history in the
     open and the bucket should never have held it. So the whole run has to be materialised
     before recovery starts rather than fetched one file at a time, and cp cannot decrypt:
         docker compose run --rm --entrypoint rclone offsite copy \
             b2:exposing-backups-2026/wal /wal-fetch-enc --include "*.tar.gz.enc"
         for f in /wal-fetch-enc/*.tar.gz.enc; do
           openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
               -in "$f" | tar -xz -C /wal-fetch
         done
     Point restore_command at /wal-fetch, the directory the segment names land back in.
     A gap in that run is the failure this whole chain exists to avoid, so read the names
     back before trusting a moment in time: they must be unbroken from the base backup's
     ending segment to the moment asked for. A tar of a segment is unpacked under the name
     Postgres will ask for, which is why it was tarred rather than encrypted raw.
     To read the run back, the 24 hex digits are timeline(8) plus one segment number split
     in two: the middle 8 are the logical file and the last 8 are that segment's INDEX
     WITHIN the file, not a byte offset. The position in the history is therefore
     middle * (4GB / wal_segment_size) + last, which at 16MB segments means middle*256 +
     last, so ...000000FF is followed by ...01000000. Read the last field as an offset and
     the check invents gaps that are not there; that false alarm cost a full re-run on
     2026-12-06, on a bucket whose real run was unbroken across all 349 segments.
     Files in that directory that are not 24 hex digits are not segments: a .backup or
     .history suffix marks a base backup or a timeline fork, and archive_status/ and
     summaries/ are directories. Ignore them rather than reporting them as missing.

  7. Start only the database, with the directory from step 6 mounted where
     restore_command expects it, and watch the log:
         docker compose up -d postgres
         docker compose logs -f --tail=100 postgres
     Four lines have to appear, in this order, before anything else is believed:
         redo starts at ...
         consistent recovery state reached at ...
         selected new timeline ID: 2
         archive recovery complete
     Then, and only then, "database system is ready to accept connections".
     Do not treat that last line as the finish signal on its own. A server that is still
     in recovery prints it too, and a server that never entered recovery prints it fastest
     of all, which is how step 6's missing signal file looked like a successful restore.

  8. Check the moment you actually landed on, before any user touches it:
         docker compose exec -T postgres psql -U exposing -d exposing -c \
             'select max(created_at) from comments_comment;'
     The number must be at or just under the timestamp from step 6. If it is the base
     backup's own date, the WAL was never replayed, whatever the log said.
     Where the pre-incident database is still reachable, do not eyeball this. Ask both
     sides the same question and require the same answer, table by table:
         select count(*) from comments_comment where created_at <= '<the target>';
     That count is what the recovered copy must hold. It is the only check here that
     separates a recovery that stopped at the target from one that never started.
     Then start the rest, and delete the tarball from step 4 once you are sure.
EOF
    exit 0
fi

echo "locating the dump"
if [ -z "$SRC_FILE" ]; then
    SRC_FILE="$(in_container 'ls -1t /backups/exposing-*.dump.enc 2>/dev/null | head -1' | tr -d '\r' || true)"
    if [ -z "$SRC_FILE" ]; then
        echo "FAIL: no encrypted dump exists in /backups yet." >&2
        echo "The dump job writes one per BACKUP_INTERVAL. Check whether it started:" >&2
        echo "  docker compose logs --tail=40 dbdump" >&2
        exit 1
    fi
fi
echo "  $SRC_FILE"

[ -n "${BACKUP_PASSWORD:-}" ] || BACKUP_PASSWORD="$(env_get BACKUP_PASSWORD)"
if [ -z "${BACKUP_PASSWORD:-}" ]; then
    echo "FAIL: BACKUP_PASSWORD is not set here and not in deploy/.env, so nothing can be decrypted." >&2
    exit 1
fi
export BACKUP_PASSWORD

echo "checking the digest, then decrypting"
# The two checks are separate because they fail for different reasons: a digest
# mismatch means the bytes changed in transit or on the bucket, and a decrypt failure
# means the password is not the one that was used to write it.
if ! in_container "
    set -e
    f='$SRC_FILE'
    [ -f \"\$f\" ] || { echo 'FAIL: that file is not in /backups on this box'; exit 1; }
    if [ -f \"\$f.sha256\" ]; then
        want=\$(cat \"\$f.sha256\")
        got=\$(openssl dgst -sha256 \"\$f\" | awk '{print \$2}')
        [ \"\$want\" = \"\$got\" ] || { echo \"FAIL: digest mismatch, want \$want got \$got\"; exit 1; }
        echo '  sha256 matches the sidecar'
    else
        echo '  note: no .sha256 sidecar, so integrity is whatever pg_restore says next'
    fi
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \\
        -in \"\$f\" -out /tmp/restore.check
    echo \"  decrypted to \$(wc -c < /tmp/restore.check) bytes\"
    pg_restore --list /tmp/restore.check > /tmp/restore.toc
    echo \"  archive parses: \$(grep -c '^[0-9][0-9]*; ' /tmp/restore.toc) objects, \\
of which \$(grep -cE '^[0-9][0-9]*; [0-9]+ [0-9]+ TABLE ' /tmp/restore.toc) tables\"
"; then
    echo "FAIL: this dump cannot be read. Treat the backup job as down." >&2
    exit 1
fi

if [ -z "$TARGET_DB" ]; then
    echo
    echo "The dump decrypts and parses. Nothing was restored."
    echo "To go further: sh restore.sh --into exposing_drill"
    exit 0
fi

if [ -n "$LIVE_DB" ] && [ "$TARGET_DB" = "$LIVE_DB" ]; then
    echo
    echo "REFUSED: --into $TARGET_DB is the live database named in deploy/.env." >&2
    echo "A restore drill writes to a scratch name. If the real database is gone and" >&2
    echo "this is the actual recovery, say so with --into $TARGET_DB-recovered." >&2
    exit 1
fi

echo
echo "restoring into $TARGET_DB"
# A second container, so a fresh /tmp and a second decrypt. Deliberate: the verify
# step above is the one that should be fast enough to run on a schedule, and folding
# the two together would mean the safe mode pays for the drill.
if ! in_container "
    set -e
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \\
        -pass env:BACKUP_PASSWORD -in '$SRC_FILE' -out /tmp/restore.check
    if [ '$REPLACE' = '1' ]; then
        dropdb -U '$LIVE_USER' --if-exists '$TARGET_DB'
    fi
    createdb -U '$LIVE_USER' '$TARGET_DB'
    rc=0
    pg_restore -U '$LIVE_USER' -d '$TARGET_DB' --no-owner --no-privileges \\
        /tmp/restore.check 2>/tmp/restore.err || rc=\$?
    # Exit 1 from pg_restore is the ordinary case, not a failure: it means an object
    # in the dump could not be created, and on a database that already carries the
    # roles and extensions that is often nothing. Read the list, do not trust the code.
    echo \"  pg_restore exited \$rc\"
    echo '  what it complained about:'
    sed 's/^/    /' /tmp/restore.err | head -15
    echo '  largest tables, as ANALYZE sees them:'
    psql -U '$LIVE_USER' -d '$TARGET_DB' -q -c 'ANALYZE;'
    psql -U '$LIVE_USER' -d '$TARGET_DB' -tAc \\
        \"select relname || ': ' || greatest(reltuples::bigint,0) from pg_class where relkind='r' and relnamespace='public'::regnamespace order by reltuples desc limit 10\"
    [ \"\$rc\" -le 1 ]
"; then
    echo "FAIL: the restore did not finish. The scratch database is still there; drop it" >&2
    echo "with the last command below and read what pg_restore wrote to stderr." >&2
    exit 1
fi

echo
echo "Done. The copy lives beside the real one and nothing points at it. Read it with:"
echo "  docker compose exec -it postgres psql -U $LIVE_USER -d $TARGET_DB"
echo "When you are finished, remove it so it stops being a second copy of every user's data:"
echo "  docker compose exec -T postgres dropdb -U $LIVE_USER $TARGET_DB"
