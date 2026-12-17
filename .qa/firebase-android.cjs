// Firebase Management API helpers, driven by the push service account.
//   node .qa/firebase-android.cjs get            -> prints the Android app record
//   node .qa/firebase-android.cjs config         -> writes a fresh native/google-services.json
//   node .qa/firebase-android.cjs set <sha1>     -> adds that SHA-1 fingerprint (writes to the cloud)
const fs = require('fs');
const crypto = require('crypto');

const sa = JSON.parse(fs.readFileSync('D:/project-68b3fbf3-2ebb-43c5-999-firebase-adminsdk-fbsvc-a9ae854a07.json', 'utf8'));
const APP = '1:950092766429:android:32eb1b299600a8dfd18f34';
const BASE = `https://firebase.googleapis.com/v1beta1/projects/${sa.project_id}/androidApps/${encodeURIComponent(APP)}`;

const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase',
    aud: sa.token_uri,
    sub: sa.client_email,
    iat: now,
    exp: now + 3600,
  }));
  const input = `${head}.${claim}`;
  const sig = b64url(crypto.createSign('RSA-SHA256').update(input).sign(sa.private_key));
  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${input}.${sig}`,
  });
  const row = await res.json();
  if (!row.access_token) throw new Error('no token: ' + JSON.stringify(row).slice(0, 200));
  return row.access_token;
}

async function call(method, url, t, body, raw) {
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (raw) return { status: res.status, text: await res.text() };
  return { status: res.status, json: await res.json().catch(() => null) };
}

(async () => {
  const mode = process.argv[2] || 'get';
  const t = await token();
  if (mode === 'get') {
    const r = await call('GET', BASE, t);
    console.log(r.status, JSON.stringify(r.json, null, 1));
    return;
  }
  if (mode === 'config') {
    const r = await call('GET', `${BASE}/config`, t, undefined, true);
    if (r.status !== 200 || !r.text || !r.text.startsWith('{')) { console.log('FAIL', r.status, r.text.slice(0, 200)); return; }
    const wrapper = JSON.parse(r.text);
    const raw = wrapper.configFileContents || r.text;
    // The API hands the file back base64 encoded.
    const body = Buffer.from(raw, 'base64').toString('utf8').trim().startsWith('{')
      ? Buffer.from(raw, 'base64').toString('utf8')
      : raw;
    const parsed = JSON.parse(body);
    const c = parsed.client && parsed.client[0];
    console.log('package:', c && c.client_info && c.client_info.android_client_info && c.client_info.android_client_info.package_name);
    console.log('android_info:', JSON.stringify(c && c.android_info));
    console.log('oauth types:', (c && c.oauth_client || []).map(o => o.client_type).join(','));
    fs.writeFileSync('native/google-services.json', body);
    console.log('wrote native/google-services.json', body.length, 'bytes');
    return;
  }
  if (mode === 'set') {
    const sha1 = (process.argv[3] || '').toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(sha1)) { console.log('give a 40 hex char sha1'); return; }
    const r = await call('GET', BASE, t);
    const have = (r.json && r.json.sha1Hashes) || [];
    if (have.includes(sha1)) { console.log('already registered', have.join(' ')); return; }
    const next = [...have, sha1];
    const w = await fetch(`${BASE}?updateMask=sha1Hashes`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sha1Hashes: next }),
    });
    const row = await w.json().catch(() => null);
    console.log('PATCH', w.status, JSON.stringify(row && row.sha1Hashes ? row.sha1Hashes : row).slice(0, 300));
    return;
  }
  console.log('unknown mode');
})().catch(e => console.log('ERR', String(e).slice(0, 300)));
