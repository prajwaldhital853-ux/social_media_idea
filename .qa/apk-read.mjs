import fs from 'node:fs';

const apk = process.argv[2];
const buf = fs.readFileSync(apk);
const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

let eocd = -1;
for (let i = buf.length - 65536; i < buf.length - 22; i++) {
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
  const method = view.getUint16(p + 10, true);
  const crc = view.getUint32(p + 16, true);
  const csize = view.getUint32(p + 20, true);
  const usize = view.getUint32(p + 24, true);
  const nameLen = view.getUint16(p + 28, true);
  const extraLen = view.getUint16(p + 30, true);
  const commentLen = view.getUint16(p + 32, true);
  const local = view.getUint32(p + 42, true);
  const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
  entries.push({ name, method, crc, csize, usize, local, nameLen });
  p += 46 + nameLen + extraLen + commentLen;
}

export function dataOf(e) {
  const lhNameLen = view.getUint16(e.local + 26, true);
  const lhExtraLen = view.getUint16(e.local + 28, true);
  const start = e.local + 30 + lhNameLen + lhExtraLen;
  const raw = buf.subarray(start, start + e.csize);
  return e.method === 8 ? zlibInflate(raw) : Buffer.from(raw);
}
function zlibInflate(raw) {
  return zlib inflate placeholder;
}
