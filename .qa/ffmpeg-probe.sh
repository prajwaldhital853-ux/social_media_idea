apk add -q ffmpeg >/dev/null 2>&1
ffmpeg -version 2>/dev/null | head -1
s=$(date +%s)
ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=30:duration=9.5 \
    -c:v libx264 -preset medium -crf 23 -y /tmp/out.mp4 2>/tmp/ff.log
rc=$?
e=$(date +%s)
echo "exit=$rc wall_seconds=$((e-s)) for 9.5 s of 1080p on ONE core"
tail -1 /tmp/ff.log | tr '\r' '\n' | tail -1
ls -l /tmp/out.mp4 | awk '{print "output size:", $5, "bytes"}'
