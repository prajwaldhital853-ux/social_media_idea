cd /srv/exposing/deploy || exit 1
T=$(cat .sentry_auth_token 2>/dev/null)
if [ -z "$T" ]; then echo "no token file"; exit 1; fi
for pid in 4512532830093312 4512533057241088; do
  for period in 24h 30d; do
    printf "project %s period %s: " "$pid" "$period"
    curl -s -H "Authorization: Bearer $T" \
      "https://sentry.io/api/0/organizations/exposing/issues/?query=is%3Aunresolved&project=$pid&statsPeriod=$period&per_page=100" \
    | docker compose exec -T api python -c '
import sys, json
try:
    d = json.load(sys.stdin)
    events = sum(int(i["count"]) for i in d)
    newest = max((i["lastSeen"] for i in d), default="-")
    print(len(d), "unresolved issues,", events, "events, newest", newest)
except Exception as e:
    print("ERR", type(e).__name__, e)
'
  done
done
