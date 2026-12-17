#!/bin/sh
# Sample the box while a load stage runs. One line every few seconds into $1, for $2 seconds.
# Everything here is read-only: cgroup stats, /proc, and two pg_stat_activity counts.
log="$1"
secs="${2:-120}"
end=$(( $(date +%s) + secs ))
while [ "$(date +%s)" -lt "$end" ]; do
  load=$(cut -d' ' -f1-3 /proc/loadavg)
  mem=$(free -m | awk 'NR==2{printf "%d/%dMB avail=%d", $3, $2, $7}')
  pg=$(docker exec exposing-postgres-1 psql -U exposing -d exposing -tAc "select count(*) from pg_stat_activity" 2>/dev/null)
  pga=$(docker exec exposing-postgres-1 psql -U exposing -d exposing -tAc "select count(*) from pg_stat_activity where state='active'" 2>/dev/null)
  stats=$(docker stats --no-stream --format '{{.Name}}={{.CPUPerc}}/{{.MemPerc}}' 2>/dev/null | tr '\n' ' ')
  echo "$(date -u +%H:%M:%S) load=$load mem=$mem pg=$pg pgactive=$pga $stats" >> "$log"
  sleep 5
done
