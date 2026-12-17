#!/bin/sh
# Measure a single API replica by giving it the `api` alias on a private network, so the
# generator's Host header stays one Django accepts while DNS resolves to one container.
set -e
cd /var/tmp/loadtest

docker network create lt_one >/dev/null 2>&1 || true
docker network connect --alias api lt_one exposing-api-1 >/dev/null 2>&1 || true

: > /var/tmp/loadtest/out-single.jsonl
rm -f /var/tmp/loadtest/done-single

for c in 1 4 8 16; do
  sh /var/tmp/loadtest/reset_pg.sh > /dev/null 2>&1 || true
  docker rm -f "ltgen-single-$c" >/dev/null 2>&1 || true
  docker run --name "ltgen-single-$c" --network lt_one -v /var/tmp/loadtest:/x \
    exposing-web:latest node /x/gen.mjs --base http://api:8000/api --seats /x/seats.json \
    --anchor 10046 --mix read --conc "$c" --dur 15 --label "single-$c" \
    >> /var/tmp/loadtest/out-single.jsonl 2>&1
  docker rm -f "ltgen-single-$c" >/dev/null 2>&1 || true
done

docker network disconnect lt_one exposing-api-1 >/dev/null 2>&1 || true
docker network rm lt_one >/dev/null 2>&1 || true
echo DONE > /var/tmp/loadtest/done-single
