import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({
    query: `query{__schema{queryType{fields{name type{kind name ofType{kind name}}}}}}`,
  }),
});
const j = await res.json();
const kw = (process.argv[2] || 'credential').toLowerCase();
for (const f of j.data.__schema.queryType.fields) {
  if (!f.name.toLowerCase().includes(kw)) continue;
  const t = f.type;
  console.log(f.name + ' -> ' + (t.name || t.ofType?.name || t.ofType?.ofType?.name || t.kind));
}
