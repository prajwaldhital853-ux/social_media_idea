import zlib from 'node:zlib';

const URL = process.argv[2];
const get = async (from, to) => {
  const res = await fetch(URL, { headers: { Range: `bytes=${from}-${to}` } });
  return Buffer.from(await res.arrayBuffer());
};

const head = await fetch(URL, { method: 'HEAD' });
const size = Number(head.headers.get('content-length'));
const tail = await get(size - 65536, size - 1);
const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
let eocd = -1;
for (let i = tail.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
const cdCount = view.getUint16(eocd + 10, true);
const cdSize = view.getUint32(eocd + 12, true);
const cdOffset = view.getUint32(eocd + 16, true);
const cd = await get(cdOffset, cdOffset + cdSize - 1);
const dv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
const entries = [];
let p = 0;
while (p + 46 <= cd.length && dv.getUint32(p, true) === 0x02014b50) {
  const method = dv.getUint16(p + 10, true);
  const csize = dv.getUint32(p + 20, true);
  const usize = dv.getUint32(p + 24, true);
  const nameLen = dv.getUint16(p + 28, true);
  const extraLen = dv.getUint16(p + 30, true);
  const commentLen = dv.getUint16(p + 32, true);
  const local = dv.getUint32(p + 42, true);
  const name = cd.slice(p + 46, p + 46 + nameLen).toString('utf8');
  entries.push({ name, method, csize, usize, local });
  p += 46 + nameLen + extraLen + commentLen;
}
console.log('entries:', entries.length, 'of', cdCount, 'apk bytes:', size);
const hits = entries.filter(e => /chime|\.hbc|\.bundle|assets\/.*wav/i.test(e.name));
for (const e of hits.slice(0, 20)) console.log(' hit:', e.name, e.method ? 'deflate' : 'store', e.usize);

const bundle = entries.find(e => /assets\/index\..*\.bundle$|\.hbc$/i.test(e.name));
if (bundle) {
  const localHead = await get(bundle.local, bundle.local + 29);
  const lv = new DataView(localHead.buffer, localHead.byteOffset, localHead.byteLength);
  const ln = lv.getUint16(26, true);
  const ex = lv.getUint16(28, true);
  const dataStart = bundle.local + 30 + ln + ex;
  const raw = await get(dataStart, dataStart + bundle.csize - 1);
  const body = bundle.method ? zlib.inflateRawSync(raw) : raw;
  const text = body.toString('latin1');
  for (const probe of ['soundAlertsSub', 'exposing-sound', 'comment on your post', 'chime.wav', 'preferredForwardBufferDuration', 'waitsToMinimizeStalling']) {
    console.log(probe, '->', text.includes(probe) ? 'PRESENT' : 'absent');
  }
  console.log('bundle bytes:', body.length);
}
