/** Every address the map lists must still answer 200 after the soft-404 fix, because a
 *  404 inside a sitemap is worse than a soft one. Checks the door each page reads. */
const fs = require('fs');

const API = process.argv[2] || 'http://127.0.0.1:8001';
const SITE = 'https://exposing.online';
const FORWARD = { 'X-Forwarded-Proto': 'https' };

const reelPostId = (key) => (key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key);

const door = (path) => {
  const m = /^\/(post|video)\/([^/]+)(\/media\/.+)?$/.exec(path);
  if (m) return `/api/posts/${m[1] === 'video' ? reelPostId(m[2]) : m[2]}/`;
  if (/^\/marketplace\/[^/]+$/.test(path)) return `/api/marketplace/${path.split('/')[2]}/`;
  if (/^\/u\/[^/]+$/.test(path)) return `/api/profiles/${encodeURIComponent(path.split('/')[2])}/`;
  return null;
};

const xml = fs.readFileSync(process.argv[3] || '.qa/local-sitemap.xml', 'utf8');
const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(SITE, ''));
const every = Math.max(1, Number.parseInt(process.argv[4] || '1', 10) || 1);
const pause = Math.max(0, Number.parseInt(process.argv[5] || '0', 10) || 0);
const rows = urls
  .map((u) => ({ path: u, api: door(u) }))
  .filter((r) => r.api)
  .filter((r, i) => i % every === 0);

let bad = 0;
let done = 0;
const queue = rows.slice();

async function worker() {
  while (queue.length) {
    const r = queue.shift();
    try {
      const res = await fetch(API + r.api, { headers: FORWARD, signal: AbortSignal.timeout(8000) });
      if (!res.ok && res.status !== 429) {
        bad += 1;
        console.log(res.status + ' ' + r.path + ' -> ' + r.api);
      }
      await res.arrayBuffer();
    } catch (e) {
      bad += 1;
      console.log('FAIL ' + r.path + ' -> ' + r.api + ' ' + (e && e.message));
    }
    done += 1;
    if (pause) await new Promise((res) => setTimeout(res, pause));
  }
}

(async () => {
  console.log('checking ' + rows.length + ' mapped addresses against ' + API);
  await Promise.all([worker(), worker(), worker(), worker()]);
  console.log('done ' + done + ', problems ' + bad + ' (429s from the limiter are not counted)');
})();
