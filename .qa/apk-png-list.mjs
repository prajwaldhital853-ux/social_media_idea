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
  const name = new TextDecoder().decode(cd.subarray(p + 46, p + 46 + nameLen));
  entries.push({ name, method, csize, usize, local });
  p += 46 + nameLen + extraLen + commentLen;
}

const pngs = entries.filter(e => e.name.startsWith('res/') && e.name.endsWith('.png'));
console.log('res png count', pngs.length);
console.log('\nnames matching brand/notif/icon:');
for (const e of pngs) if (/notif|icon|bell|expos|splash|logo/i.test(e.name)) console.log(' ', e.name, e.csize, '/', e.usize);

console.log('\nlargest 12 res pngs:');
for (const e of [...pngs].sort((a, b) => b.usize - a.usize).slice(0, 12)) console.log(' ', e.name, e.csize, '/', e.usize);
