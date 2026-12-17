// The other Firebase management host, which is what the console itself talks to.
const fs = require('fs'), crypto = require('crypto'), https = require('https');
const SA = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const SHA1 = 'fde53981b68ee85951b67954f0e825bfbd657bbb';
const b64 = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const now = Math.floor(Date.now() / 1000);
const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claim = b64(JSON.stringify({ iss: SA.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
const sig = b64(crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(SA.private_key));
function req(host, method, path, body, auth) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const r = https.request({ host, path, method, headers: { ...auth, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, x => {
      let s = ''; x.on('data', d => (s += d)); x.on('end', () => res({ status: x.statusCode, body: s }));
    });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
}
(async () => {
  const t = await req('oauth2.googleapis.com', 'POST', '/token', { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }, { 'Content-Type': 'application/json' });
  const tok = JSON.parse(t.body || '{}').access_token;
  if (!tok) { console.log('TOKEN FAILED', t.body.slice(0, 200)); return; }
  const auth = { Authorization: `Bearer ${tok}` };
  const H = 'firebasemanagement.googleapis.com', P = 'project-68b3fbf3-2ebb-43c5-999', A = '1:950092766429:android:32eb1b299600a8dfd18f34';
  const read = await req(H, 'GET', `/v1/projects/${P}/androidApps/${encodeURIComponent(A)}`, null, auth);
  console.log('GET v1 androidApps ->', read.status, read.body.replace(/\s+/g, ' ').slice(0, 300));
  const tries = [
    [`/v1/projects/${P}/androidApps/${encodeURIComponent(A)}/certs`, { certType: 'SHA_1', fingerPrint: SHA1 }],
    [`/v1/projects/${P}/androidApps/${encodeURIComponent(A)}/certs`, { shaKind: 'SHA_1', name: SHA1 }],
    [`/v1/projects/${P}/androidApps/${encodeURIComponent(A)}:addCert`, { certType: 'SHA_1', fingerPrint: SHA1 }],
  ];
  for (const [p, payload] of tries) {
    const r = await req(H, 'POST', p, payload, auth);
    console.log('POST', p, JSON.stringify(payload), '->', r.status, r.body.replace(/\s+/g, ' ').slice(0, 220));
    if (r.status === 200) break;
  }
})();
