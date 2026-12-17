#!/bin/sh
# Drop idle application connections so a measurement starts from a known pool size.
# Django reopens on demand and CONN_HEALTH_CHECKS is on, so a request that lands on a
# terminated socket reconnects instead of failing.
docker exec exposing-postgres-1 psql -U exposing -d exposing -tAc \
  "select count(*) from (select pg_terminate_backend(pid) from pg_stat_activity
     where state = 'idle' and client_addr is not null and pid <> pg_backend_pid()) s"
sleep 3
docker exec exposing-postgres-1 psql -U exposing -d exposing -tAc "select count(*) from pg_stat_activity"
