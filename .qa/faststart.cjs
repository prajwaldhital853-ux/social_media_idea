const fs = require('fs');
const urls = fs.readFileSync('.qa/videos.txt', 'utf8').split(/\r?\n/).filter(Boolean);
function walk(b) {
  const out = []; let off = 0;
  while (off + 8 <= b.length) {
    const size = b.readUInt32BE(off);
    const type = b.toString('ascii', off + 4, off + 8).replace(/[^\x20-\x7e]/g, '?');
    if (size === 1) { out.push(type + ':64'); break; }
    if (size < 8) { out.push('end@' + off); break; }
    out.push(type + ':' + size); off += size;
  }
  return out;
}
(async () => {
  for (const raw of urls) {
    const key = (raw.match(/\/media\/(.*)$/) || [null, raw])[1];
    const direct = 'https://media.exposing.online/' + key.replace(/^\/+/, '');
    let head;
    try {
      const r = await fetch(direct, { headers: { Range: 'bytes=0-8191' } });
      head = Buffer.from(await r.arrayBuffer());
      const total = (r.headers.get('content-range') || '').split('/')[1] || '?';
      const brand = head.length > 12 ? head.toString('ascii', 8, 12) : '?';
      console.log(key.slice(0, 46), 'brand=' + brand, 'size=' + total, 'boxes=' + walk(head).slice(0, 4).join(','));
    } catch (e) { console.log(key.slice(0, 46), 'ERR', e.message); }
  }
})();
