// Sample the live map and ask whether every promised address actually opens.
const UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const file = process.argv[2] || '.qa/live-sitemap.xml';
const xml = await import('node:fs').then(m => m.readFileSync(file, 'utf8'));
const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]);
const stride = Math.max(1, Math.floor(locs.length / 24));
const picks = locs.filter((_, i) => i % stride === 0).concat(locs.slice(-3));

const bad = [];
let ok = 0;
for (const url of picks) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, cache: 'no-store' });
  const html = res.status === 200 ? await res.text() : '';
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/) || [])[1] || '';
  const hollow = res.status === 200 && /does not exist|not found/i.test(title);
  if (res.status !== 200 || hollow) bad.push(`${url} -> ${res.status} ${title}`);
  else ok += 1;
}
console.log(`checked ${picks.length} of ${locs.length} addresses, ${ok} open`);
bad.forEach(row => console.log('MISS ' + row));
