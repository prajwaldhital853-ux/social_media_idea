// Every SHA the Firebase record already holds, and every method the API offers for adding one.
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
  const H = 'firebase.googleapis.com';
  const P = 'project-68b3fbf3-2ebb-43c5-999';
  const A = '1:950092766429:android:32eb1b299600a8dfd18f34';

  const read = await req(H, 'GET', `/v1beta1/projects/${P}/androidApps/${encodeURIComponent(A)}`, null, auth);
  const row = JSON.parse(read.body);
  console.log('sha1Hashes', JSON.stringify(row.sha1Hashes || []));
  console.log('sha256Hashes', JSON.stringify(row.sha256Hashes || []));
  console.log('our EAS sha1', SHA1, 'present:', (row.sha1Hashes || []).some(s => s.replace(/:/g, '').toLowerCase() === SHA1));

  const doc = await req(H, 'GET', '/$discovery/rest?version=v1beta1', null, {});
  console.log('discovery status', doc.status, 'bytes', doc.body.length);
  const j = JSON.parse(doc.body);
  const lines = [];
  const scan = (node, path) => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'resources' && v) for (const [rn, rv] of Object.entries(v)) scan(rv, `${path}/${rn}`);
      if (k === 'methods' && v) for (const [mn, mv] of Object.entries(v)) {
        const p = `${path}/${mn}`;
        if (/sha/i.test(p) || /sha/i.test(mv?.path || '')) lines.push(`${mv.id} ${mv.method} ${mv.path}`);
        scan(mv, path);
      }
    }
  };
  scan(j.resources, '');
  console.log('sha methods:\n' + (lines.join('\n') || 'none'));
  const schemas = j.schemas || {};
  for (const [sn, sd] of Object.entries(schemas)) {
    if (/sha/i.test(sn) || Object.keys(sd.properties || {}).some(p => /sha/i.test(p))) {
      console.log('schema', sn, JSON.stringify(sd.properties));
    }
  }
})();
