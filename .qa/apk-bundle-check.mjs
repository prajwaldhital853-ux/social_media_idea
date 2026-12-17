/**
 * What the phone will really install, read straight out of the archive.
 *
 * A build log that says "finished" only proves EAS built something. The two fixes most likely
 * to vanish on the way are the bell's mark, which the notifications plugin resizes into the
 * resource folders, and a new route, which has to survive the bundle. Both are checked here
 * without pulling the whole apk down: the zip's central directory sits at the end of the file,
 * and the bundle is fetched by byte range.
 */
import zlib from 'node:zlib';

const URL = process.argv[2];
if (!URL) throw new Error('pass the apk url');

const get = async (from, to) => {
  const res = await fetch(URL, { headers: { Range: `bytes=${from}-${to}` } });
  if (!res.ok && res.status !== 206) throw new Error(`range read failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

const head = await fetch(URL, { method: 'HEAD' });
const size = Number(head.headers.get('content-length'));
console.log('apk bytes', size, '| accept-ranges', head.headers.get('accept-ranges'));

const tail = await get(size - 65536, size - 1);
const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
let eocd = -1;
for (let i = tail.length - 22; i >= 0; i--) {
  if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
}
if (eocd < 0) throw new Error('no end-of-central-directory in the last 64k');
const cdCount = view.getUint16(eocd + 10, true);
const cdSize = view.getUint32(eocd + 12, true);
const cdOffset = view.getUint32(eocd + 16, true);
console.log('entries', cdCount, 'central directory at', cdOffset, 'size', cdSize);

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
  const name = new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen));
  entries.push({ name, method, csize, usize, local });
  p += 46 + nameLen + extraLen + commentLen;
}

const icons = entries.filter(e => /notification|drawable-.*icon/i.test(e.name));
console.log('\nicon-ish resources:');
for (const e of icons) console.log(' ', e.name, e.csize, 'bytes stored,', e.usize, 'uncompressed');
const res = entries.filter(e => e.name.startsWith('res/'));
console.log('res/ entries', res.length, '| pngs', res.filter(e => e.name.endsWith('.png')).length);

const bundle = entries.find(e => e.name.endsWith('index.android.bundle'));
console.log('\nbundle', bundle?.name, bundle?.csize, 'compressed /', bundle?.usize, 'raw');

const routes = entries.filter(e => /^res\/.*contact|contact/i.test(e.name)).length;
console.log('resource entries naming contact:', routes);

const body = await get(bundle.local, bundle.local + 30 + bundle.csize);
const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
const nameLen = bv.getUint16(26, true);
const extraLen = bv.getUint16(28, true);
const data = body.subarray(30 + nameLen + extraLen, 30 + nameLen + extraLen + bundle.csize);
const raw = bundle.method === 8 ? zlib.inflateRawSync(data) : data;
console.log('bundle bytes', raw.length, 'magic', [...raw.subarray(0, 4)].map(b => b.toString(16)).join(' '));

const MARKS = [
  ['the in-app contact screen', 'complaints@exposing.online'],
  ['the contact page wording', 'Coins, purchases and promotions'],
  ['the complaint door label', 'writeComplaint'],
  ['the switch toast string', 'switchedTo'],
  ['the footer tagline', 'tagline'],
  ['the mailto door', 'mailto:'],
  ['the poster tile prop', 'poster'],
];
// A preview build runs Hermes, so the bundle is compiled bytecode and its literals sit in the
// string table rather than as readable source. Both encodings are searched, because the table is
// UTF-16 on one side of that magic number and UTF-8 on the other.
const has = (needle) => {
  const u16 = Buffer.from(needle.split('').join('\0'), 'latin1');
  return raw.includes(Buffer.from(needle, 'latin1')) || raw.includes(u16);
};
console.log('\nmarkers in the shipped bundle:');
for (const [what, needle] of MARKS) console.log(has(needle) ? ' IN  ' : ' OUT ', what, `(${needle})`);
