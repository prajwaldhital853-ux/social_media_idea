import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const Q = `query($n:String!){
  __type(name:$n){
    name
    kind
    fields { name args { name type { kind name ofType { kind name ofType { kind name ofType { name } } } } } type { kind name ofType { kind name ofType { name } } } }
    inputFields { name type { kind name ofType { kind name ofType { kind name } } } }
  }
}`;
const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({ query: Q, variables: { n: process.argv[2] } }),
});
const j = await res.json();
const tn = (t) => { let c = t; while (c && !c.name) c = c.ofType; return c ? c.name : '?'; };
for (const f of (j.data?.__type?.fields) || []) {
  console.log(f.name + '(' + (f.args || []).map(a => a.name + ':' + tn(a.type)).join(', ') + ')');
}
for (const f of (j.data?.__type?.inputFields) || []) {
  console.log('  input ' + f.name + ':' + tn(f.type));
}
if (!j.data?.__type?.fields && !j.data?.__type?.inputFields) console.log(JSON.stringify(j).slice(0, 300));
