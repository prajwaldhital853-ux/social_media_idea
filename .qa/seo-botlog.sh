#!/bin/sh
# Genuine Google crawls only: Googlebot always arrives from a 66.249.x.x edge, so this
# separates the real crawler from the local probes that merely wear its user agent.
docker logs exposing-nginx-1 2>&1 | grep -i googlebot | grep -E '66\.249\.' > /tmp/g.txt
echo "real Googlebot hits: $(wc -l < /tmp/g.txt)"
echo "--- status tally:"
sed -E 's/.*"[A-Z]+ [^"]*" ([0-9]{3}).*/\1/' /tmp/g.txt | sort | uniq -c | sort -rn
echo "--- what got a 301:"
grep ' 301 ' /tmp/g.txt | sed -E 's/.*"([A-Z]+) ([^" ]*) [^"]*" 301 "([^"]*)".*/\1 \2 -> referer \3/' | sort | uniq -c | sort -rn | head -8
echo "--- what got a 401:"
grep ' 401 ' /tmp/g.txt | sed -E 's/.*"([A-Z]+) ([^" ]*) [^"]*" 401.*/\1 \2/' | sort | uniq -c | head -8
echo "--- the shelves, exactly:"
for p in / /explore /video /marketplace /people /contact /sitemap.xml /robots.txt; do
  printf "%-14s %s\n" "$p" "$(grep -cE "\"(GET|HEAD) $p HTTP" /tmp/g.txt)"
done
echo "--- newest 12 real hits:"
tail -12 /tmp/g.txt | sed -E 's/^\S+ \S+ \S+ \[([^]]*)\] "([A-Z]+) ([^" ]*) [^"]*" ([0-9]{3}).*/\4 \3  (\1)/'
