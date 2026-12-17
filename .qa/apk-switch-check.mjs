import fs from 'node:fs';
import zlib from 'node:zlib';

const buf = fs.readFileSync(process.argv[2]);
const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let eocd = -1;
for (let i = buf.length - 4; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
const cdCount = view.getUint16(eocd + 10, true);
let p = view.getUint32(eocd + 16, true);
const entries = [];
for (let n = 0; n < cdCount; n++) {
  if (view.getUint32(p, true) !== 0x02014b50) break;
  const e = {
    method: view.getUint16(p + 10, true),
    csize: view.getUint32(p + 20, true),
    local: view.getUint32(p + 42, true),
    name: buf.toString('utf8', p + 46, p + 46 + view.getUint16(p + 28, true)),
  };
  entries.push(e);
  p += 46 + view.getUint16(p + 28, true) + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
}
const dataOf = (e) => {
  const nl = view.getUint16(e.local + 26, true);
  const el = view.getUint16(e.local + 28, true);
  const raw = buf.subarray(e.local + 30 + nl + el, e.local + 30 + nl + el + e.csize);
  return e.method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
};

const bundle = entries.find(e => e.name.endsWith('index.android.bundle'));
const raw = dataOf(bundle);
console.log('bundle', bundle.name, raw.length, 'bytes, magic', [...raw.subarray(0, 4)].map(b => b.toString(16)).join(' '));

const MARKS = [
  ['switch breadcrumb, way out', 'leaving this seat for @'],
  ['switch breadcrumb, arrived', 'stood on the new seat'],
  ['noteStep writes through the notebook', 'step: '],
  ['focus seeded before the listeners', 'isFocused'],
  ['the flash flag the feed reads', 'flashed'],
  ['quiet the players on blur', 'quietAll'],
];
const has = (needle) => {
  const u16 = Buffer.from(needle.split('').join('\0'), 'latin1');
  return raw.includes(Buffer.from(needle, 'latin1')) || raw.includes(u16);
};
for (const [what, needle] of MARKS) console.log(has(needle) ? ' IN  ' : ' OUT ', what, `(${needle})`);
