import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const secret = st.auth.sessionSecret;
const USER_ID = '7c19af6c-d26e-44d4-9938-b81f6422638e';
const HELLOY_ACCOUNT = '3d53e477-c4b2-4dec-a2c3-aeba0a035e4d';
const PERMISSIONS = (process.argv[2] || 'PUBLISH').split(',');
const SECRETS = path.join(os.homedir(), '.config', 'neptech', 'secrets.md');

async function g(query, variables) {
  const res = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'expo-session': secret },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
}

const j = await g(
  `mutation($d:CreateAccessTokenInput!){
     accessToken{ createAccessToken(createAccessTokenData:$d){ token accessToken{ id visibleTokenPrefix createdAt scopes{ type accountID permissions } } } }
   }`,
  {
    d: {
      actorID: USER_ID,
      note: 'Exposing backend: send push notifications to @helloy/exposing',
      scopes: [{ type: 'ACCOUNT', accountID: HELLOY_ACCOUNT, permissions: PERMISSIONS }],
    },
  },
);

if (j.errors) {
  console.log('ERR ' + j.errors.map(e => e.message).join(' / ').slice(0, 400));
  process.exit(1);
}

const created = j.data.accessToken.createAccessToken;
const block = [
  '',
  '## Expo (helloy / EAS project @helloy/exposing)',
  '# Minted ' + new Date().toISOString().slice(0, 10) + ' through expo.dev GraphQL as a scoped access token:',
  '# account scope = helloy (' + HELLOY_ACCOUNT + '), permissions = ' + PERMISSIONS.join(' ') + '.',
  '# Destination is EXPO_PUSH_TOKEN in /srv/exposing/deploy/.env on the VPS. Revoke at',
  '# expo.dev -> helloy account -> Settings -> Access tokens.',
  'EXPO_PUSH_TOKEN=' + created.token,
  '# token id: ' + created.accessToken.id,
  '',
].join('\n');

fs.appendFileSync(SECRETS, block, 'utf8');
console.log('written to', SECRETS, 'prefix', created.accessToken.visibleTokenPrefix, 'length', created.token.length);
console.log('scopes echo:', JSON.stringify(created.accessToken.scopes));
