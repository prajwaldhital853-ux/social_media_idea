import fs from 'fs';

const f = 'reports/exposing-system-guide-2026-12-10.html';
const map = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const lines = fs.readFileSync(f, 'utf8').split('\n');
let fixed = 0;
const out = lines.map((line) => {
  if (!line.includes('class="pg"></span>')) return line;
  const m = line.match(/href="#([a-z0-9]+)"/);
  if (!m || map[m[1]] === undefined) {
    console.log('cannot fix:', line.slice(0, 90));
    return line;
  }
  fixed++;
  return line.replace('class="pg"></span>', 'class="pg">' + map[m[1]] + '</span>');
});
fs.writeFileSync(f, out.join('\n'));
console.log('empty spans fixed:', fixed);
