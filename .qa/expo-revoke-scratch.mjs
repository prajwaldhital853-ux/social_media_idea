import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const KEEP = 'GlPa4';

async function g(query, variables) {
  const res = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
}

const list = await g('query{viewer{ accessTokens{ id visibleTokenPrefix note createdAt revokedAt } }}');
if (list.errors) {
  console.log('list failed:', JSON.stringify(list.errors).slice(0, 300));
  process.exit(1);
}
const rows = list.data.viewer.accessTokens;
console.log('tokens on the helloy user:', rows.length);
for (const row of rows) {
  console.log(' ', row.visibleTokenPrefix, row.createdAt, row.revokedAt ? 'REVOKED' : 'live', (row.note || '').slice(0, 46));
}
const doomed = rows.filter(r => r.visibleTokenPrefix !== KEEP && !r.revokedAt);
console.log('to delete:', doomed.length);
for (const row of doomed) {
  const out = await g('mutation($id:ID!){accessToken{deleteAccessToken(id:$id){id}}}', { id: row.id });
  console.log(' delete', row.visibleTokenPrefix, out.errors ? 'ERR ' + out.errors[0].message.slice(0, 90) : 'ok');
}
const after = await g('query{viewer{ accessTokens{ id visibleTokenPrefix revokedAt } }}');
console.log('remaining live:', (after.data?.viewer?.accessTokens || []).filter(r => !r.revokedAt).map(r => r.visibleTokenPrefix));
