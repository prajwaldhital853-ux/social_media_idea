import fs from 'fs';

const file = 'reports/exposing-system-guide-2026-12-10.html';
const mode = process.argv[2];
let html = fs.readFileSync(file, 'utf8');

if (mode === 'slots') {
  let a = 0;
  let b = 0;
  html = html.replace(/<span class="d"><\/span><\/a>/g, () => {
    a++;
    return '<span class="d"></span><span class="pg">00</span></a>';
  });
  html = html.replace(/<p><a href="#([a-z0-9]+)">([^<]*)<\/a><\/p>/g, (m, id, term) => {
    b++;
    return '<p><a href="#' + id + '">' + term + '</a><span class="d"></span><span class="pg">00</span></p>';
  });
  console.log('toc slots', a, 'index slots', b);
}

if (mode === 'fill') {
  const map = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  let miss = 0;
  html = html.replace(/<a href="#([a-z0-9]+)">([^<]*)<\/a><span class="d"><\/span><span class="pg">00<\/span>/g, (m, id, term) => {
    const n = map[id];
    if (n === undefined) { miss++; console.log('MISS index', id); return m; }
    return m.replace('>00</span>', '>' + String(n).padStart(2, '0') + '</span>');
  });
  html = html.replace(/<a href="#([a-z0-9]+)"><span class="t">([^<]*)<\/span><span class="d"><\/span><span class="pg">00<\/span>/g, (m, id, term) => {
    const n = map[id];
    if (n === undefined) { miss++; console.log('MISS toc', id); return m; }
    return m.replace('>00</span>', '>' + String(n).padStart(2, '0') + '</span>');
  });
  const left = (html.match(/class="pg">00</g) || []).length;
  console.log('missing', miss, 'placeholders left', left);
}

fs.writeFileSync(file, html);
