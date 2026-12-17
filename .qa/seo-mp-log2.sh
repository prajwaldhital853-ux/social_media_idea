docker logs exposing-nginx-1 2>&1 | grep -E '66\.249\.' > /tmp/g2.txt
echo "=== every Google-range hit on /marketplace (any user agent), newest last"
grep -E '"(GET|HEAD) /marketplace[ /?]' /tmp/g2.txt | sed -E 's/^(\S+) \S+ \S+ \[([^]]*)\] "([A-Z]+) ([^" ]*) [^"]*" ([0-9]{3}) ([0-9]+).*"([^"]*)".*/\2 | \5 \6 bytes | \3 \4 | \7/' | tail -12
echo "=== user agents seen from Google ranges today"
grep '09/Dec/2026' /tmp/g2.txt | sed -E 's/.*"([^"]*)"$/\1/' | cut -c1-90 | sort | uniq -c | sort -rn | head
