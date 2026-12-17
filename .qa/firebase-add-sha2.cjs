// Registers the current EAS release keystore's SHA-1 and SHA-256 on the Firebase
// Android app (the cure for Credential Manager failing with code 10), then reads the
// record back to prove it. The service-account key on disk is never printed.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

const SA = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'neptech', 'firebase-project-68b3fbf3.json'), 'utf8'));
const PROJECT = 'project-68b3fbf3-2ebb-43c5-999';
const APP = '1:950092766429:android:32eb1b299600a8dfd18f34';
const WANT = {
  SHA_1: 'e6874331977a82882895e168cb6aed5cf18d8c8c',
  SHA_256: 'a49ff88a06ad9d7f0cfb388ed071eedc4157dcc3fded14e8b357edc9430fa8fd',
};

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

function call(host, method, apiPath, body, token) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    const req = https.request({ host, path: apiPath, method, headers }, r => {
      let s = ''; r.on('data', d => (s += d)); r.on('end', () => res({ status: r.statusCode, body: s }));
    });
    req.on('error', rej);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  const tok = await call('oauth2.googleapis.com', 'POST', '/token', {
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: `${head}.${claim}.${sig}`,
  });
  const { access_token: token } = JSON.parse(tok.body);
  if (!token) { console.log('TOKEN FAILED:', tok.body.slice(0, 200)); return; }

  const enc = encodeURIComponent(APP);
  const listPath = `/v1beta1/projects/${PROJECT}/androidApps/${enc}/sha`;
  const list = await call('firebase.googleapis.com', 'GET', listPath, null, token);
  console.log('READ ->', list.status, list.body.slice(0, 600).replace(/\s+/g, ' '));
  if (list.status === 200) {
    const have = (JSON.parse(list.body).certificates || [])
      .map(c => (c.shaHash || '').replace(/:/g, '').toLowerCase());
    for (const [kind, hex] of Object.entries(WANT)) {
      if (have.includes(hex)) { console.log(kind, 'already registered'); continue; }
      const bodies = [
        { shaHash: hex, certType: kind, displayName: 'EAS release keystore' },
        { shaHash: hex, certType: kind },
      ];
      let done = false;
      for (const body of bodies) {
        const r = await call('firebase.googleapis.com', 'POST', listPath, body, token);
        console.log(`ADD ${kind} ->`, r.status, r.body.replace(/\s+/g, ' ').slice(0, 300));
        if (r.status === 200) { done = true; break; }
      }
      if (!done) console.log(kind, 'NOT ADDED');
    }
    const back = await call('firebase.googleapis.com', 'GET', listPath, null, token);
    if (back.status === 200) {
      console.log('FINAL:', (JSON.parse(back.body).certificates || [])
        .map(c => `${c.certType || c.shaKind} ${(c.shaHash || '').slice(0, 12)}…`).join(' | '));
    }
  } else if (list.status === 403) {
    console.log('service account cannot read/write this Firebase project; owner console click required');
  }
})();
