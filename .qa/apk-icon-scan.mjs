import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const apk = process.argv[2];
const outDir = process.argv[3] || 'D:/Temp/apk/out';
const buf = fs.readFileSync(apk);
const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

let eocd = -1;
for (let i = Math.max(0, buf.length - 65536); i <= buf.length - 22; i++) {
  if (view.getUint32(i, true) === 0x06054b50) eocd = i;
}
if (eocd < 0) throw new Error('no end-of-central-directory');
const cdCount = view.getUint16(eocd + 10, true);
const cdSize = view.getUint32(eocd + 12, true);
const cdOffset = view.getUint32(eocd + 16, true);

const entries = [];
let p = cdOffset;
for (let n = 0; n < cdCount; n++) {
  if (view.getUint32(p, true) !== 0x02014b50) break;
  const e = {
    method: view.getUint16(p + 10, true),
    csize: view.getUint32(p + 20, true),
    usize: view.getUint32(p + 24, true),
    local: view.getUint32(p + 42, true),
    name: buf.toString('utf8', p + 46, p + 46 + view.getUint16(p + 28, true)),
  };
  entries.push(e);
  p += 46 + view.getUint16(p + 28, true) + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
}

function dataOf(e) {
  const nameLen = view.getUint16(e.local + 26, true);
  const extraLen = view.getUint16(e.local + 28, true);
  const start = e.local + 30 + nameLen + extraLen;
  const raw = buf.subarray(start, start + e.csize);
  return e.method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
}

const pngs = entries.filter(e => e.name.startsWith('res/') && e.name.endsWith('.png'));
console.log('res/ png entries:', pngs.length);

const named = pngs.filter(e => /notif|expos|icon|bell|logo|splash/i.test(e.name));
console.log('\nnamed after the brand or the bell:');
for (const e of named) console.log(' ', e.name, e.csize, '/', e.usize);

fs.mkdirSync(outDir, { recursive: true });
const byDims = new Map();
for (const e of pngs) {
  const d = dataOf(e);
  if (d.length < 24 || d.readUInt32BE(0) !== 0x89504e47) continue;
  const w = d.readUInt32BE(16);
  const h = d.readUInt32BE(20);
  const key = `${w}x${h}`;
  if (!byDims.has(key)) byDims.set(key, []);
  byDims.get(key).push({ e, d });
}
for (const key of ['108x108', '192x192', '144x144', '216x216', '288x288', '576x576', '384x384']) {
  const hits = byDims.get(key) || [];
  console.log('\n', key, '->', hits.length, 'file(s)');
  for (const { e, d } of hits) {
    const safe = e.name.replace(/[\/\\]/g, '_');
    fs.writeFileSync(path.join(outDir, safe), d);
    console.log('   ', e.name, d.length, 'bytes ->', path.join(outDir, safe));
  }
}
