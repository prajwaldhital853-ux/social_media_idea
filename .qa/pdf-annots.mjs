import fs from 'fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const doc = await getDocument({ data: new Uint8Array(fs.readFileSync(process.argv[2])) }).promise;
const out = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const anns = await page.getAnnotations();
  for (const a of anns) {
    if (a.subtype !== 'Link') continue;
    out.push({ page: n, dest: typeof a.dest === 'string' ? a.dest : JSON.stringify(a.dest)?.slice(0, 80), url: a.url || '' });
  }
}
console.log('link annotations:', out.length);
console.log(JSON.stringify(out.slice(0, 12), null, 1));
