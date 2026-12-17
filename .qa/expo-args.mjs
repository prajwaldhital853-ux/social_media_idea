import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const secret = st.auth.sessionSecret;

const res = await fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'expo-session': secret },
  body: JSON.stringify({
    query: `query($n:String!){__type(name:$n){fields{name args{name type{kind name ofType{kind name ofType{kind name}}}}}}}`,
    variables: { n: 'RootQuery' },
  }),
});
const j = await res.json();
const show = process.argv.slice(2);
for (const f of j.data.__type.fields) {
  if (!show.includes(f.name)) continue;
  console.log(f.name + '(' + (f.args || []).map(a => a.name + ':' + (a.type.name || a.type.ofType?.name || a.type.ofType?.ofType?.name || a.type.kind)).join(', ') + ')');
}
