// Lists recent unresolved backend issues so a reported 500 can be matched to its
// traceback. Nothing secret is printed.
import fs from 'node:fs';

const text = fs.readFileSync('C:/Users/Dell/.config/neptech/secrets.md', 'utf8');
const token = (text.match(/auth_token: (\S+)/) || [])[1];
const H = { Authorization: `Bearer ${token}` };
const ORG = 'exposing';
const PROJECT = 'exposing-frontend';

const issues = await (await fetch(
  `https://us.sentry.io/api/0/organizations/${ORG}/issues/?query=is:unresolved&statsPeriod=14d&limit=40&project=${PROJECT}`,
  { headers: H }
)).json();
if (!Array.isArray(issues)) { console.log(JSON.stringify(issues).slice(0, 300)); process.exit(0); }
for (const i of issues) {
  console.log(i.shortId.padEnd(10), String(i.count).padStart(6), i.level, i.title.slice(0, 100));
}
