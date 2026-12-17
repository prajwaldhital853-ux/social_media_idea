// The Service Consumers API is what the Firebase console drives when it "creates an OAuth
// client for Android". Read it first: does an ANDROID client exist for online.exposing?
const fs = require('fs');
const crypto = require('crypto');

const sa = JSON.parse(fs.readFileSync('D:/project-68b3fbf3-2ebb-43c5-999-firebase-adminsdk-fbsvc-a9ae854a07.json', 'utf8'));
const PROJECT_NUMBER = '950092766429';
const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function token(scope) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email, sub: sa.client_email, scope, aud: sa.token_uri, iat: now, exp: now + 3600,
  }));
  const input = `${head}.${claim}`;
  const sig = b64url(crypto.createSign('RSA-SHA256').update(input).sign(sa.private_key));
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${input}.${sig}`,
  });
  const row = await res.json();
  if (!row.access_token) throw new Error(JSON.stringify(row).slice(0, 200));
  return row.access_token;
}

(async () => {
  const t = await token('https://www.googleapis.com/auth/cloud-platform');
  const url = `https://serviceconsumers.googleapis.com/v1/projects/${PROJECT_NUMBER}/clients`;
  const res = await fetch(url, { headers: { authorization: `Bearer ${t}` } });
  const row = await res.json().catch(() => null);
  console.log('GET clients', res.status);
  if (!row) { console.log('no body'); return; }
  if (row.error) { console.log(JSON.stringify(row.error).slice(0, 400)); return; }
  for (const c of row.clients || []) {
    console.log('-', c.name.split('/').pop(), c.type, JSON.stringify({
      package: c.packageName, cert: c.certificateHash, audience: c.audienceClientId,
      client_id: String(c.oauthClientId || '').slice(0, 30),
    }));
  }
  console.log('total', (row.clients || []).length);
})().catch(e => console.log('ERR', String(e).slice(0, 300)));
