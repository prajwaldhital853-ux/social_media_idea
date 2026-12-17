#!/bin/sh
# PITR drill step 2: boot the staged tree as a throwaway cluster with recovery.signal
# present, watch for the four recovery log lines, ask the recovered copy its newest
# row, then tear everything down.
set -eu
cd /srv/exposing/deploy
LIVE_DB=$(grep -E '^POSTGRES_DB=' .env | tail -1 | cut -d= -f2 | tr -d '"')
docker volume rm exposing_drill_pgdata 2>/dev/null || true
docker volume create exposing_drill_pgdata >/dev/null
docker run --rm -v exposing_dbdump:/src:ro -v exposing_drill_pgdata:/data alpine \
    sh -c 'cp -a /src/drill/data/. /data/ && echo "files copied: $(ls /data | wc -l)"'
docker rm -f exposing-drill-pg 2>/dev/null || true
docker run -d --name exposing-drill-pg -e PGDATA=/var/lib/postgresql/data \
    -v exposing_drill_pgdata:/var/lib/postgresql/data \
    -v exposing_dbdump:/b:ro postgres:18-alpine
i=0
while [ $i -lt 60 ]; do
    if docker logs exposing-drill-pg 2>&1 | grep -q "archive recovery complete"; then break; fi
    i=$((i+1)); sleep 2
done
echo "---- recovery log lines:"
docker logs exposing-drill-pg 2>&1 | grep -E "redo starts|consistent recovery state|selected new timeline|archive recovery complete|ready to accept connections" | head -8
echo "---- recovered cluster answers:"
echo "chat_message rows: $(docker exec exposing-drill-pg psql -U exposing -d "$LIVE_DB" -tAc "select count(*) from chat_message")"
echo "chat_message newest: $(docker exec exposing-drill-pg psql -U exposing -d "$LIVE_DB" -tAc "select max(created_at) from chat_message")"
echo "live newest: $(docker compose exec -T postgres psql -U exposing -d "$LIVE_DB" -tAc "select max(created_at) from chat_message")"
docker rm -f exposing-drill-pg
docker volume rm exposing_drill_pgdata
docker compose run --rm --no-deps -T --entrypoint "" dbdump /bin/sh -c 'rm -rf /backups/drill /backups/drill-base /backups/drill-walenc'
echo DRILL_CLEANED
