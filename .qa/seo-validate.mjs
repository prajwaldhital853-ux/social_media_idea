import fs from 'node:fs';

const file = process.argv[2] || '.qa/sitemap-check.xml';
const xml = fs.readFileSync(file, 'utf8');
const urls = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(m => m[1]);
const locs = urls.map(b => (b.match(/<loc>([^<]*)<\/loc>/) || [])[1]).filter(Boolean);
const hosts = new Set(locs.map(u => new URL(u).origin));

const kind = (u) => {
  const p = new URL(u).pathname;
  if (p === '/') return 'home';
  if (p.startsWith('/post/')) return 'post';
  if (p.startsWith('/video/')) return p === '/video' ? 'shelf' : 'reel';
  if (p.startsWith('/u/')) return 'profile';
  if (p.startsWith('/marketplace/')) return 'listing';
  if (p === '/marketplace' || p === '/explore' || p === '/people') return 'shelf';
  if (p.startsWith('/legal/')) return 'legal';
  return 'other';
};

const tally = {};
for (const u of locs) tally[kind(u)] = (tally[kind(u)] || 0) + 1;

const dupes = locs.length - new Set(locs).size;
const withLastmod = urls.filter(b => b.includes('<lastmod>')).length;
const badLastmod = urls
  .map(b => (b.match(/<lastmod>([^<]*)<\/lastmod>/) || [])[1])
  .filter(Boolean)
  .filter(v => Number.isNaN(new Date(v).getTime()));
const badUrl = locs.filter(u => !/^https:\/\/exposing\.online\/[^\s]*$/.test(u));
const declared = (xml.match(/<sitemapindex/g) || []).length ? 'index' : 'urlset';

console.log('root element   :', declared);
console.log('urls           :', locs.length, '(limit 50,000)');
console.log('distinct hosts :', [...hosts].join(', '));
console.log('duplicates     :', dupes);
console.log('with lastmod   :', withLastmod);
console.log('bad lastmod    :', badLastmod.length);
console.log('off-pattern    :', badUrl.slice(0, 4));
console.log('by kind        :', JSON.stringify(tally));
console.log('bytes          :', xml.length);
console.log('sample         :', locs.slice(0, 3).join(' '), '...', locs.slice(-2).join(' '));
