import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({ query: 'query{__schema{mutationType{fields{name args{name type{kind name ofType{kind name ofType{name}}}}}}} queryType{fields{name args{name type{kind name ofType{name}}}}}}' }),
});
const j = await res.json();
if (j.errors) { console.log('ERR ' + j.errors.map(e => e.message).join(' / ').slice(0, 300)); process.exit(0); }
const kw = (process.argv[2] || 'firebase').toLowerCase();
const tn = (t) => { let c = t; while (c && !c.name) c = c.ofType; return c ? c.name : '?'; };
console.log('--- mutations');
for (const f of j.data.__schema.mutationType.fields) {
  if (!f.name.toLowerCase().includes(kw)) continue;
  console.log(f.name + '(' + (f.args || []).map(a => a.name + ':' + tn(a.type)).join(', ') + ')');
}
console.log('--- queries');
for (const f of j.data.__schema.queryType.fields) {
  if (!f.name.toLowerCase().includes(kw)) continue;
  console.log(f.name + '(' + (f.args || []).map(a => a.name + ':' + tn(a.type)).join(', ') + ')');
}
