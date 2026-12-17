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

const wanted = ['AndroidManifest.xml', 'resources.arsc'];
const NEEDLES = [
  'com.google.firebase.messaging.default_notification_color',
  'com.google.firebase.messaging.default_notification_icon',
  'com.google.firebase.messaging.default_notification_channel_id',
  'expo.modules.notifications.default_notification_color',
  'expo.modules.notifications.default_notification_icon',
  'notification_icon',
  'notification_large',
  'exposing',
  'expo.modules.notifications',
];

for (const name of wanted) {
  const e = entries.find(x => x.name === name);
  if (!e) { console.log(name, 'MISSING'); continue; }
  const d = dataOf(e);
  const ascii = d.toString('latin1');
  const utf16 = d.toString('utf16le');
  console.log('\n' + name, d.length, 'bytes');
  for (const needle of NEEDLES) {
    console.log('  ', ascii.includes(needle) || utf16.includes(needle) ? 'IN  ' : 'OUT ', needle);
  }
}
