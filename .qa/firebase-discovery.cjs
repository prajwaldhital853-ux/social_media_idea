// What does the Firebase Management API itself say about adding a SHA? The discovery
// document is the answer rather than a guess: it lists every method and every field name.
const fs = require('fs'), crypto = require('crypto'), https = require('https');
const SA = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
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
  const P = 'project-68b3fbf3-2ebb-43c5-999';
  const A = '1:950092766429:android:32eb1b299600a8dfd18f34';

  const read = await req('firebase.googleapis.com', 'GET', `/v1beta1/projects/${P}/androidApps/${encodeURIComponent(A)}`, null, auth);
  console.log('READ v1beta1 ->', read.status, read.body.replace(/\s+/g, ' ').slice(0, 400));

  const doc = await req('firebase.googleapis.com', 'GET', '/$discovery/rest?version=v1beta1', null, {});
  if (doc.status !== 200) { console.log('DISCOVERY FAILED', doc.status, doc.body.slice(0, 200)); return; }
  const j = JSON.parse(doc.body);
  const hits = [];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'methods' && v) for (const [name, m] of Object.entries(v)) walk(m, `${path}.${name}`);
      else if (v && typeof v === 'object' && (k === 'resources')) walk(v, path);
      else if (/sha/i.test(k)) hits.push([path, k, JSON.stringify(v).slice(0, 400)]);
      else if (v && typeof v === 'object' && k === 'schemas') for (const [sn, sd] of Object.entries(v)) {
        if (/sha/i.test(sn)) hits.push([`schema:${sn}`, sn, JSON.stringify(sd).slice(0, 500)]);
      }
    }
  };
  walk(j.resources, '');
  console.log(hits.slice(0, 40).map(h => h.join(' | ')).join('\n'));
})();
