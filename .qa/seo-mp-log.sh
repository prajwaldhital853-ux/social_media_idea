docker logs exposing-nginx-1 2>&1 | grep -i googlebot | grep -E '66\.249\.' > /tmp/g.txt
echo "=== every real Googlebot hit on /marketplace or /api/marketplace (newest last)"
grep -E '"(GET|HEAD) (/marketplace|/api/marketplace)' /tmp/g.txt | sed -E 's/^\S+ \S+ \S+ \[([^]]*)\] "([A-Z]+) ([^" ]*) [^"]*" ([0-9]{3}) ([0-9]+).*/\1  \4  \2 \3  bytes=\5/' | tail -20
echo "=== total real Googlebot hits today"
grep -c '09/Dec/2026' /tmp/g.txt
echo "=== what real Googlebot asked the API for today"
grep '09/Dec/2026' /tmp/g.txt | grep '/api/' | sed -E 's/.*"(GET|POST) ([^" ]*) [^"]*" ([0-9]{3}).*/\3 \1 \2/' | sort | uniq -c | sort -rn | head -15
