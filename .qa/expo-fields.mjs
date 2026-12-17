import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));

async function g(query, variables) {
  const res = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
}

const j = await g('query{__schema{queryFields{name} mutationFields{name}}}');
const all = [...(j.data?.__schema?.queryFields || []), ...(j.data?.__schema?.mutationFields || [])].map(f => f.name);
const want = process.argv[2] ? process.argv[2] : 'push|token|access|secret|cred';
console.log(all.filter(n => new RegExp(want, 'i').test(n)).join('\n'));
