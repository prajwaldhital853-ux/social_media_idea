import fs from 'fs';

const h = fs.readFileSync('reports/exposing-system-guide-2026-12-10.html', 'utf8');
const map = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const toc = [...h.matchAll(/<a href="#([a-z0-9]+)"><span class="t">[^<]*<\/span><span class="d"><\/span><span class="pg">(\d+)<\/span><\/a>/g)];
const idx = [...h.matchAll(/<p><a href="#([a-z0-9]+)">[^<]*<\/a><span class="d"><\/span><span class="pg">(\d+)<\/span><\/p>/g)];
const rows = [...toc, ...idx];
const bad = rows.filter((r) => +r[2] !== map[r[1]]);
console.log('toc rows with numbers:', toc.length, '| index rows:', idx.length, '| wrong:', bad.length);
bad.slice(0, 10).forEach((r) => console.log('  BAD', r[1], 'printed', r[2], 'actual', map[r[1]]));
console.log('unfilled placeholders:', (h.match(/class="pg">00</g) || []).length);
console.log('non-grey colors:', [...new Set(h.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g))].filter((c) => {
  const x = c.slice(1);
  const r = parseInt(x.length === 3 ? x.split('').map((d) => d + d).join('') : x.slice(0, 6), 16);
  const R = (r >> 16) & 255, G = (r >> 8) & 255, B = r & 255;
  return !(R === G && G === B);
}));
