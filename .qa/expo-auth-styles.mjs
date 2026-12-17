import os from 'node:os';
import fs from 'node:fs';

const st = JSON.parse(fs.readFileSync(os.homedir() + '/.expo/state.json', 'utf8'));
const secret = st.auth.sessionSecret;

const query = 'query{meUserActor{id username accounts{id}}}';
const styles = {
  cookie: { cookie: 'auth-service-session=' + secret },
  auth_header: { authentication: secret },
  bearer: { authorization: 'Bearer ' + secret },
};

for (const [name, extra] of Object.entries(styles)) {
  const res = await fetch('https://api.expo.dev/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extra },
    body: JSON.stringify({ query }),
  });
  const j = await res.json().catch(() => ({}));
  const summary = j.errors
    ? 'errors: ' + j.errors.map(e => e.message).join(' / ').slice(0, 160)
    : 'data: ' + JSON.stringify(j.data).slice(0, 200);
  console.log(name, res.status, summary);
}
