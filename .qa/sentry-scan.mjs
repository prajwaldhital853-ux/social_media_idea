// Scans the events of a Sentry issue for specific request URLs (e.g. the warn door).
import fs from 'node:fs';

const text = fs.readFileSync('C:/Users/Dell/.config/neptech/secrets.md', 'utf8');
const token = (text.match(/auth_token: (\S+)/) || [])[1];
const H = { Authorization: `Bearer ${token}` };
const issueId = process.argv[2];
const needle = process.argv[3] || 'warn';

const evs = await (await fetch(
  `https://us.sentry.io/api/0/organizations/exposing/issues/${issueId}/events/?statsPeriod=14d&per_page=100`,
  { headers: H }
)).json();
if (!Array.isArray(evs)) { console.log(JSON.stringify(evs).slice(0, 200)); process.exit(0); }
let hits = 0;
for (const e of evs) {
  const dump = JSON.stringify({ c: e.contexts, d: e.data });
  if (dump.includes(needle)) {
    hits++;
    const ctx = e.contexts || {};
    const req = ctx.request || {};
    console.log('HIT', e.eventID, e.dateCreated, 'url:', req.url, 'method:', req.method);
    const culprit = (e.tags || []).filter(t => ['culprit', 'server_name', 'level'].includes(t.key));
    console.log('   tags:', JSON.stringify(culprit));
  }
}
console.log('scanned', evs.length, 'events;', hits, 'with', JSON.stringify(needle));
