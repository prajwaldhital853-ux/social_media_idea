#!/bin/sh
# Re-run with diagnostics: stage, start, and if the cluster does not reach archive
# recovery, print the ownership and the log tail before cleaning anything.
set -eu
cd /srv/exposing/deploy
BP=$(grep -E '^BACKUP_PASSWORD=' .env | tail -1 | cut -d= -f2- | tr -d '"')
LIVE_DB=$(grep -E '^POSTGRES_DB=' .env | tail -1 | cut -d= -f2 | tr -d '"')

docker compose run --rm --entrypoint rclone offsite copy b2:exposing-backups-2026/base /backups/drill-base 2>&1 | grep -cvE "NOTICE|^$" || true
docker compose run --rm --entrypoint rclone offsite copy b2:exposing-backups-2026/wal /backups/drill-walenc 2>&1 | grep -cvE "NOTICE|^$" || true
echo PULL_DONE

docker compose run --rm --no-deps -T --entrypoint "" \
    --env "BACKUP_PASSWORD=$BP" dbdump /bin/sh -c '
set -e
mkdir -p /backups/drill/tars /backups/drill/wal /backups/drill/data/pg_wal
for f in /backups/drill-base/exposing-base-*/*.enc; do
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
      -in "$f" -out "/backups/drill/tars/$(basename "${f%.enc}")"
done
tar -xzf /backups/drill/tars/base.tar.gz -C /backups/drill/data
tar -xzf /backups/drill/tars/pg_wal.tar.gz -C /backups/drill/data/pg_wal
[ -f /backups/drill/tars/backup_manifest ] && cp /backups/drill/tars/backup_manifest /backups/drill/data/
printf "\nrestore_command = \"cp /b/drill/wal/%%f %%p\"\n" >> /backups/drill/data/postgresql.auto.conf
touch /backups/drill/data/recovery.signal
n=0
for f in /backups/drill-walenc/*.tar.gz.enc; do
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSWORD \
      -in "$f" | tar -xz -C /backups/drill/wal
  n=$((n+1))
done
echo "staged: cluster $(ls /backups/drill/data | wc -l) files, segments $(ls /backups/drill/wal | wc -l)"
'

docker volume rm exposing_drill_pgdata 2>/dev/null || true
docker volume create exposing_drill_pgdata >/dev/null
docker run --rm -v exposing_dbdump:/src:ro -v exposing_drill_pgdata:/data alpine \
    sh -c 'cp -a /src/drill/data/. /data/; echo "owner sample:"; ls -ln /data | head -4'

docker rm -f exposing-drill-pg 2>/dev/null || true
docker run -d --name exposing-drill-pg -e PGDATA=/var/lib/postgresql/data \
    -v exposing_drill_pgdata:/var/lib/postgresql/data \
    -v exposing_dbdump:/b:ro postgres:18-alpine
i=0
while [ $i -lt 60 ]; do
    if docker logs exposing-drill-pg 2>&1 | grep -q "archive recovery complete"; then break; fi
    if [ "$(docker inspect -f "{{.State.Running}}" exposing-drill-pg 2>/dev/null || echo no)" != "true" ]; then break; fi
    i=$((i+1)); sleep 2
done
echo "---- recovery log lines:"
docker logs exposing-drill-pg 2>&1 | grep -E "redo starts|consistent recovery state|selected new timeline|archive recovery complete|ready to accept connections" | head -8 || true
echo "---- container state: $(docker inspect -f "{{.State.Status}} exit={{.State.ExitCode}}" exposing-drill-pg 2>/dev/null || echo gone)"
echo "---- log tail:"
docker logs --tail=25 exposing-drill-pg 2>&1 || true
