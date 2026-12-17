import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const query = fs.readFileSync(process.argv[2], 'utf8');
const variables = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : undefined;

const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({ query, variables }),
});
const j = await res.json();
const text = JSON.stringify(j.errors ? j.errors : j.data, null, 1);
console.log(text.slice(0, 2500));
