import fs from 'fs';

const h = fs.readFileSync('reports/exposing-system-guide-2026-12-10.html', 'utf8');
const map = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rows = [...h.matchAll(/<span class="pg">(\d+)<\/span>/g)];
let bad = 0;
const noAnchor = [];
for (const r of rows) {
  const before = h.slice(Math.max(0, r.index - 260), r.index);
  const ids = [...before.matchAll(/href="#([a-z0-9]+)"/g)];
  const last = ids[ids.length - 1];
  if (!last) { noAnchor.push(before.slice(-90)); continue; }
  if (map[last[1]] !== +r[1]) { bad++; console.log('BAD', last[1], 'printed', r[1], 'actual', map[last[1]]); }
}
console.log('pg spans:', rows.length, '| wrong:', bad, '| no anchor found:', noAnchor.length);
noAnchor.slice(0, 4).forEach((x) => console.log('  ??', x.replace(/\s+/g, ' ')));
