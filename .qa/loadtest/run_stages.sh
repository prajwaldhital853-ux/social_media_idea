#!/bin/sh
# Drive one load stage per concurrency level, resetting the Postgres pool before each,
# so every level starts from the same known state instead of inheriting the last one's
# pooled connections.
#
#   run_stages.sh <label> <mix> <dur> <conc,list> [base] [host]
label="$1"
mix="$2"
dur="$3"
concs="$4"
base="${5:-http://api:8000/api}"
host="${6:-}"

cd /var/tmp/loadtest || exit 1
: > "/var/tmp/loadtest/out-$label.jsonl"
rm -f "/var/tmp/loadtest/done-$label"

for c in $(echo "$concs" | tr ',' ' '); do
  sh /var/tmp/loadtest/reset_pg.sh > "/var/tmp/loadtest/reset-$label-$c.log" 2>&1
  docker rm -f "ltgen-$label-$c" >/dev/null 2>&1
  docker run --name "ltgen-$label-$c" --network exposing_internal -v /var/tmp/loadtest:/x \
    exposing-web:latest node /x/gen.mjs --base "$base" --seats /x/seats.json --anchor 10046 \
    ${host:+--host "$host"} --mix "$mix" --conc "$c" --dur "$dur" --label "$label-$c" \
    --out "/x/stage-$label-$c.json" >> "/var/tmp/loadtest/out-$label.jsonl" 2>&1
  docker rm -f "ltgen-$label-$c" >/dev/null 2>&1
  printf 'after conc=%s pg=%s\n' "$c" \
    "$(docker exec exposing-postgres-1 psql -U exposing -d exposing -tAc 'select count(*) from pg_stat_activity' 2>&1)" \
    >> "/var/tmp/loadtest/out-$label.jsonl"
done

echo DONE > "/var/tmp/loadtest/done-$label"
