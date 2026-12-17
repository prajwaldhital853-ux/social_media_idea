import fs from 'fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(process.argv[2])) }).promise;
const map = {};
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  for (const a of await page.getAnnotations()) {
    if (a.subtype !== 'Link' || typeof a.dest !== 'string') continue;
    const d = await doc.getDestination(a.dest);
    if (!d) continue;
    const idx = await doc.getPageIndex(d[0]);
    map[a.dest] = idx + 1;
  }
}
fs.writeFileSync(process.argv[3], JSON.stringify(map, null, 1));
console.log('anchors resolved:', Object.keys(map).length, 'pdf pages:', doc.numPages);
