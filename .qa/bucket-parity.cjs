const fs = require('fs');
const keys = fs.readFileSync('.qa/keys.txt', 'utf8').split(/\r?\n/).filter(Boolean);
const SITE = 'https://exposing.neptech.online';
const BUCKET = 'https://media.exposing.online';
async function ask(url) {
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-1' }, redirect: 'manual' });
    return { status: r.status, loc: r.headers.get('location') || '', type: r.headers.get('content-type') || '' };
  } catch (e) { return { status: 0, loc: '', type: 'ERR ' + e.message }; }
}
(async () => {
  let same = 0, diff = [];
  for (const k of keys) {
    const a = await ask(`${SITE}/media/${k}`);
    const b = await ask(`${BUCKET}/${k}`);
    const target = a.loc.replace(/^https?:\/\/[^/]+/, '');
    const matches = target === `/${k}`;
    if (b.status === 206 || b.status === 200) same += 1;
    else diff.push([k, a.status, a.type, b.status, b.type]);
    console.log(`${k.slice(0, 40)} hop=${a.status} -> ${matches ? 'THIS KEY' : a.loc.slice(0, 60)} | bucket=${b.status} ${b.type}`);
  }
  console.log(`\nkeys=${keys.length} bucket-readable=${same} broken=${diff.length}`);
  if (diff.length) console.log(JSON.stringify(diff, null, 1));
})();
