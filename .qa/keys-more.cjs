const SITE = 'https://exposing.neptech.online';
(async () => {
  const keys = new Set();
  let url = `${SITE}/api/posts/?limit=100`;
  for (let page = 0; page < 8 && url; page += 1) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    const j = await r.json().catch(() => null);
    if (!j) break;
    for (const p of j.results || []) for (const m of p.media || []) {
      const u = m.url || m.file || '';
      const c = u.indexOf('/media/');
      if (c >= 0) keys.add(u.slice(c + 7));
    }
    url = j.next_cursor ? `${SITE}/api/posts/?limit=100&cursor=${encodeURIComponent(j.next_cursor)}` : '';
  }
  require('fs').writeFileSync('.qa/keys.txt', [...keys].join('\n'));
  console.log('keys=' + keys.size);
})();
