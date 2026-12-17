import fs from 'fs';
import zlib from 'zlib';

const file = process.argv[2] || 'reports/exposing-system-guide-2026-12-10.pdf';
const want = process.argv.slice(3);
const b = fs.readFileSync(file);
const s = b.toString('latin1');
const re = /stream\r?\n/g;
let m;
const pages = [];
while ((m = re.exec(s))) {
  const start = m.index + m[0].length;
  const end = s.indexOf('endstream', start);
  if (end === -1) continue;
  let txt;
  try {
    txt = zlib.inflateSync(b.subarray(start, end)).toString('latin1');
  } catch {
    continue;
  }
  if (!txt.includes('BT')) continue;
  const strs = [...txt.matchAll(/\(((?:[^()\\]|\\.)*)\)/g)].map((x) => x[1]);
  const joined = strs
    .join('')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\24/g, "'")
    .replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
  if (joined.trim()) pages.push(joined);
}
console.log('text blocks:', pages.length);
if (want.length) {
  for (const idx of want) pages[+idx - 1] && console.log('=== page ' + idx + ' ===\n' + pages[+idx - 1].slice(0, 2600));
} else {
  pages.forEach((p, i) => console.log('[' + (i + 1) + ']', p.replace(/\s+/g, ' ').slice(0, 110)));
}
