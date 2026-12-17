const base = 'https://api.exposing.online';
let cursor = '';
let pages = 0;
let rows = 0;
for (; pages < 30; pages += 1) {
  const url = `${base}/api/posts/${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`;
  const res = await fetch(url, { headers: { 'X-Forwarded-Proto': 'https' } });
  const body = await res.json();
  const found = body.results || [];
  rows += found.length;
  console.log(`page ${pages + 1} status=${res.status} rows=${found.length} has_more=${body.has_more} cursor=${body.next_cursor ? 'yes' : 'NO'}`);
  if (!body.has_more || !body.next_cursor) break;
  cursor = body.next_cursor;
}
console.log('walked', rows, 'posts in', pages, 'pages');
