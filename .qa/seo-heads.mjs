// Reads the server-rendered head of live pages: what a crawler actually sees.
const UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const BASE = process.argv[2] || 'https://exposing.online';
const paths = process.argv.slice(3).length ? process.argv.slice(3) : ['/', '/post/10105', '/u/roshan_7', '/marketplace/634'];

const grab = (html, re) => {
  const m = html.match(re);
  return m ? m[1] : '(none)';
};

for (const path of paths) {
  const res = await fetch(BASE + path, { headers: { 'user-agent': UA }, cache: 'no-store' });
  const html = await res.text();
  console.log(`\n=== ${path}  ${res.status}  ${html.length}b`);
  console.log('title     :', grab(html, /<title>([^<]*)<\/title>/));
  console.log('desc      :', grab(html, /name="description" content="([^"]*)"/));
  console.log('og:title  :', grab(html, /property="og:title" content="([^"]*)"/));
  console.log('og:url    :', grab(html, /property="og:url" content="([^"]*)"/));
  console.log('canonical :', grab(html, /rel="canonical" href="([^"]*)"/));
  console.log('robots    :', grab(html, /name="robots" content="([^"]*)"/));
  console.log('ld+json   :', (html.match(/application\/ld\+json/g) || []).length);
}
