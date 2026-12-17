#!/bin/sh
# PITR drill step 1: decrypt the off-box base backup and WAL set, unpack a cluster
# tree on the staging volume, and point it at the materialised segments. Nothing here
# touches the live cluster.
set -eu
cd /srv/exposing/deploy
BP=$(grep -E '^BACKUP_PASSWORD=' .env | tail -1 | cut -d= -f2- | tr -d '"')

docker compose run --rm --no-deps -T --entrypoint "" \
    --env "BACKUP_PASSWORD=$BP" dbdump /bin/sh -c '
set -e
mkdir -p /backups/drill/tars /backups/drill/wal /backups/drill/data/pg_wal
for f in /backups/drill-base/exposing-base-*/*.enc; do
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
      -in "$f" -out "/backups/drill/tars/$(basename "${f%.enc}")"
done
echo "decrypted parts: $(ls /backups/drill/tars)"
tar -xzf /backups/drill/tars/base.tar.gz -C /backups/drill/data
tar -xzf /backups/drill/tars/pg_wal.tar.gz -C /backups/drill/data/pg_wal
[ -f /backups/drill/tars/backup_manifest ] && cp /backups/drill/tars/backup_manifest /backups/drill/data/
echo "cluster top: $(ls /backups/drill/data | head -6 | tr "\n" " ")"
printf "\nrestore_command = \"cp /b/drill/wal/%%f %%p\"\n" >> /backups/drill/data/postgresql.auto.conf
touch /backups/drill/data/recovery.signal
echo "signal present: $(ls /backups/drill/data/recovery.signal)"
n=0
for f in /backups/drill-walenc/*.tar.gz.enc; do
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
      -in "$f" | tar -xz -C /backups/drill/wal
  n=$((n+1))
done
echo "tars unpacked: $n, segment files: $(ls /backups/drill/wal | wc -l)"
echo "first: $(ls /backups/drill/wal | sort | head -1)"
echo "last:  $(ls /backups/drill/wal | sort | tail -1)"
'
