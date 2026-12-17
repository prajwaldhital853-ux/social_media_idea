// Reads the Firebase Android app record with the service account the client handed
// over, and adds the EAS release keystore fingerprint when the record has none.
// Google refuses an in-app sign-in for an APK whose certificate is not listed here.
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

const SA = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const PROJECT = process.argv[3];
const APP_ID = process.argv[4];
const SHA1 = process.argv[5];
const WRITE = process.argv[6] === 'write';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function post(host, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = https.request({ host, path, method: 'POST', headers: { ...headers, ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
      let s = '';
      res.on('data', d => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, body: s }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function get(path, headers) {
  return new Promise((resolve, reject) => {
    https.get({ host: 'firebase.googleapis.com', path, headers }, res => {
      let s = '';
      res.on('data', d => (s += d));
      res.on('end', () => resolve({ status: res.statusCode, body: s }));
    }).on('error', reject);
  });
}

(async () => {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: SA.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const sig = b64url(crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(SA.private_key));
  const token = await post('oauth2.googleapis.com', '/token', {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}`,
  }, { 'Content-Type': 'application/json' });
  const tok = JSON.parse(token.body || '{}').access_token;
  if (!tok) { console.log('TOKEN FAILED', token.status, token.body.slice(0, 400)); process.exit(1); }
  console.log('access token minted');

  const auth = { Authorization: `Bearer ${tok}` };
  const app = await get(`/v1beta1/projects/${PROJECT}/androidApps/${APP_ID}`, auth);
  console.log('GET androidApps ->', app.status, app.body.slice(0, 600));
  if (app.status !== 200) process.exit(1);
  const certs = (JSON.parse(app.body).certSha1s || []);
  console.log('certSha1s:', JSON.stringify(certs));
  if (certs.some(c => (c.name || '').toLowerCase() === SHA1.toLowerCase())) { console.log('already listed'); return; }
  if (!WRITE) { console.log('DRY RUN: would add', SHA1); return; }

  const add = await post('firebase.googleapis.com',
    `/v1beta1/projects/${PROJECT}/androidApps/${APP_ID}:sha`,
    { sha: { shaKind: 'SHA_1', displayName: 'EAS release keystore', name: SHA1 } },
    { ...auth, 'Content-Type': 'application/json' });
  console.log('POST :sha ->', add.status, add.body.slice(0, 500));
})();
