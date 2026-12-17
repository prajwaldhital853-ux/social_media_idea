// Read-only probe: what does the push service account actually let us change in Firebase?
const fs = require('fs');
const crypto = require('crypto');

const sa = JSON.parse(fs.readFileSync('D:/project-68b3fbf3-2ebb-43c5-999-firebase-adminsdk-fbsvc-a9ae854a07.json', 'utf8'));
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = Math.floor(Date.now() / 1000);
const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claim = b64url(JSON.stringify({
  iss: sa.client_email,
  scope: 'https://www.googleapis.com/auth/firebase https://www.googleapis.com/auth/cloud-platform',
  aud: sa.token_uri,
  sub: sa.client_email,
  iat: now,
  exp: now + 3600,
}));
const signingInput = `${head}.${claim}`;
const sig = b64url(crypto.createSign('RSA-SHA256').update(signingInput).sign(sa.private_key));
const jwt = `${signingInput}.${sig}`;

const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const get = async (url, token) => {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, json: await res.json().catch(() => null) };
};

(async () => {
  const tok = await post(sa.token_uri, `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`);
  if (!tok.json || !tok.json.access_token) { console.log('TOKEN FAIL', tok.status, JSON.stringify(tok.json).slice(0, 300)); return; }
  const t = tok.json.access_token;
  console.log('token ok, expires_in', tok.json.expires_in);
  const project = sa.project_id;

  const apps = await get(`https://firebase.googleapis.com/v1beta1/projects/${project}/androidApps`, t);
  console.log('androidApps', apps.status, JSON.stringify(apps.json).slice(0, 600));

  const meta = await get(`https://firebase.googleapis.com/v1beta1/projects/${project}`, t);
  console.log('project', meta.status, JSON.stringify(meta.json && { name: meta.json.name, displayName: meta.json.displayName, state: meta.json.state }));
})().catch(e => console.log('ERR', String(e).slice(0, 300)));
