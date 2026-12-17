// Fetches the latest events of one issue with the request/extra context so the
// failing URL can be named. Nothing secret is printed.
import fs from 'node:fs';

const text = fs.readFileSync('C:/Users/Dell/.config/neptech/secrets.md', 'utf8');
const token = (text.match(/auth_token: (\S+)/) || [])[1];
const H = { Authorization: `Bearer ${token}` };
const issueId = process.argv[2];

const evs = await (await fetch(
  `https://us.sentry.io/api/0/organizations/exposing/issues/${issueId}/events/?statsPeriod=14d&per_page=5`,
  { headers: H }
)).json();
for (const e of Array.isArray(evs) ? evs : []) {
  console.log('EVENT', e.eventID, e.dateCreated);
  console.log('  message:', (e.message || '').slice(0, 160));
  const ctx = e.contexts || {};
  const req = ctx.request || {};
  console.log('  url:', req.url, 'method:', req.method);
  console.log('  tags:', JSON.stringify(e.tags || []).slice(0, 300));
  const frames = ctx.trace?.frames || [];
  for (const f of frames.slice(-6)) console.log('  frame:', f.filename, f.function, f.lineno);
}
