import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const KEY_FILE = process.argv[2];
const HELLOY_ACCOUNT = '3d53e477-c4b2-4dec-a2c3-aeba0a035e4d';

const key = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
console.log('type:', key.type);
console.log('project_id:', key.project_id);
console.log('client_email:', key.client_email);
console.log('private_key_id:', key.private_key_id);
console.log('private_key present:', typeof key.private_key === 'string' && key.private_key.includes('BEGIN PRIVATE KEY'));

if (process.argv[3] !== '--go') { console.log('not uploaded (pass --go)'); process.exit(0); }

const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({
    query: `mutation($a:ID!,$i:GoogleServiceAccountKeyInput!){
      googleServiceAccountKey {
        createGoogleServiceAccountKey(accountId:$a, googleServiceAccountKeyInput:$i){
          id projectIdentifier privateKeyIdentifier clientEmail createdAt
        }
      }
    }`,
    variables: { a: HELLOY_ACCOUNT, i: { jsonKey: key } },
  }),
});
const j = await res.json();
if (j.errors) { console.log('ERR ' + j.errors.map(e => e.message).join(' / ').slice(0, 400)); process.exit(1); }
console.log('uploaded:', JSON.stringify(j.data.googleServiceAccountKey.createGoogleServiceAccountKey));
