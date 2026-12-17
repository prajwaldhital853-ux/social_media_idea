docker logs exposing-nginx-1 2>&1 | grep -E '66\.249\.' > /tmp/g2.txt
echo "=== Google-range API calls today (any UA)"
grep '09/Dec/2026' /tmp/g2.txt | grep -E '"(GET|POST) /api/' | sed -E 's/^\S+ \S+ \S+ \[([^]]*)\] "([A-Z]+) ([^" ]*) [^"]*" ([0-9]{3}).*/\1 | \4 | \2 \3/' | tail -25
echo "=== count by path+status"
grep '09/Dec/2026' /tmp/g2.txt | grep -E '"(GET|POST) /api/' | sed -E 's/.*"([A-Z]+) ([^"?]*)[^"]*" ([0-9]{3}).*/\3 \1 \2/' | sort | uniq -c | sort -rn | head -12
