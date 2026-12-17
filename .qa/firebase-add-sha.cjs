// Tries the documented spellings of the Firebase "add a SHA certificate" call until one
// is accepted, then reads the record back to prove the fingerprint is on file.
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');

const SA = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const PROJECT = 'project-68b3fbf3-2ebb-43c5-999';
const APP = '1:950092766429:android:32eb1b299600a8dfd18f34';
const SHA1 = 'fde53981b68ee85951b67954f0e825bfbd657bbb';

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

function call(method, path, body, auth) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const req = https.request({
      host: 'firebase.googleapis.com', path, method,
      headers: { ...auth, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) },
    }, r => { let s = ''; r.on('data', d => (s += d)); r.on('end', () => res({ status: r.statusCode, body: s })); });
    req.on('error', rej);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  const t = await call('POST', '/token', {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: `${head}.${claim}.${sig}`,
  }, { 'Content-Type': 'application/json' });
  // oauth lives on a different host, so mint separately.
  const tokReq = await new Promise((res, rej) => {
    const data = JSON.stringify({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${head}.${claim}.${sig}`,
    });
    const req = https.request({ host: 'oauth2.googleapis.com', path: '/token', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, r => {
      let s = ''; r.on('data', d => (s += d)); r.on('end', () => res(JSON.parse(s)));
    });
    req.on('error', rej); req.write(data); req.end();
  });
  const auth = { Authorization: `Bearer ${tokReq.access_token}` };
  if (!tokReq.access_token) { console.log('TOKEN FAILED', JSON.stringify(tokReq).slice(0, 200)); return; }

  const enc = encodeURIComponent(APP);
  const paths = [
    `/v1beta1/projects/${PROJECT}/androidApps/${enc}/sha`,
    `/v1beta1/projects/${PROJECT}/androidApps/${APP}/sha`,
    `/v1beta1/projects/${PROJECT}/androidApps/${APP.split(':').pop()}:sha`,
  ];
  const payload = { shaKind: 'SHA_1', displayName: 'EAS release keystore', name: SHA1 };
  for (const p of paths) {
    const r = await call('POST', p, payload, auth);
    console.log(p, '->', r.status, r.body.replace(/\s+/g, ' ').slice(0, 260));
    if (r.status === 200) break;
  }
  const back = await call('GET', `/v1beta1/projects/${PROJECT}/androidApps/${APP}`, null, auth);
  console.log('READ BACK ->', back.status, (JSON.parse(back.body).certSha1s || []).map(c => c.name).join(','));
})();
