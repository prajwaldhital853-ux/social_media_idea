import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': st.auth.sessionSecret },
  body: JSON.stringify({ query: 'query{__schema{queryType{fields{name args{name type{kind name ofType{kind name ofType{kind name ofType{name}}}}}}}}}' }),
});
const j = await res.json();
const typeName = (t) => {
  let cur = t;
  while (cur && !cur.name) cur = cur.ofType;
  return cur ? cur.name : '?';
};
for (const f of j.data.__schema.queryType.fields) {
  if (!/credential|^app$|android/i.test(f.name)) continue;
  console.log(f.name + '(' + (f.args || []).map(a => a.name + ':' + typeName(a.type)).join(', ') + ')');
}
