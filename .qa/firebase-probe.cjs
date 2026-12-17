// Probes the Firebase Management API paths with the handed-over service account, to
// find which spelling the Android app record answers to. Read only.
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

const SA = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const IDS = ['project-68b3fbf3-2ebb-43c5-999', '950092766429'];
const APP = '32eb1b299600a8dfd18f34';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const now = Math.floor(Date.now() / 1000);
const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claim = b64url(JSON.stringify({
  iss: SA.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform',
  aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
}));
const sig = b64url(crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(SA.private_key));
const assertion = `${head}.${claim}.${sig}`;

function post(path, body, headers) {
  return new Promise((res, rej) => {
    const data = JSON.stringify(body);
    const req = https.request({ host: 'oauth2.googleapis.com', path, method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(data) } }, r => {
      let s = ''; r.on('data', d => (s += d)); r.on('end', () => res({ status: r.statusCode, body: s }));
    });
    req.on('error', rej); req.write(data); req.end();
  });
}
function get(host, path, headers) {
  return new Promise((res, rej) => {
    https.get({ host, path, headers }, r => {
      let s = ''; r.on('data', d => (s += d)); r.on('end', () => res({ status: r.statusCode, body: s }));
    }).on('error', rej);
  });
}

(async () => {
  const t = await post('/token', { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }, { 'Content-Type': 'application/json' });
  const tok = JSON.parse(t.body || '{}').access_token;
  if (!tok) { console.log('TOKEN FAILED', t.status, t.body.slice(0, 300)); return; }
  const auth = { Authorization: `Bearer ${tok}` };
  const tries = [
    ['/v1beta1/projects/950092766429/androidApps', 'firebase.googleapis.com'],
    ['/v1beta1/projects/project-68b3fbf3-2ebb-43c5-999/androidApps', 'firebase.googleapis.com'],
    [`/v1beta1/projects/project-68b3fbf3-2ebb-43c5-999/androidApps/${APP}`, 'firebase.googleapis.com'],
    ['/v1beta1/projects/project-68b3fbf3-2ebb-43c5-999/apps', 'firebase.googleapis.com'],
  ];
  for (const [path, host] of tries) {
    const r = await get(host, path, auth);
    console.log(path, '->', r.status, r.body.replace(/\s+/g, ' ').slice(0, 320));
  }
})();
