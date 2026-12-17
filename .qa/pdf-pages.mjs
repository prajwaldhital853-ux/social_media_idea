import fs from 'fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const file = process.argv[2];
const want = process.argv.slice(3).map(Number).filter(Boolean);
const data = new Uint8Array(fs.readFileSync(file));
const doc = await getDocument({ data, useSystemFonts: true }).promise;
console.log('pages:', doc.numPages);
const list = want.length ? want : Array.from({ length: doc.numPages }, (_, i) => i + 1);
for (const n of list) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const txt = tc.items.map((i) => i.str).join(' ');
  console.log('[' + n + '] ' + txt.replace(/\s+/g, ' ').slice(0, 240));
}
