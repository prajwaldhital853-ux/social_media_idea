// The APK is signed with the v2/v3 scheme only, so there is no META-INF/CERT.RSA to read.
// The certificate lives in the APK Signing Block, which sits just before the central
// directory, so the last 64 KB of the file holds it.
const fs = require('fs');
const crypto = require('crypto');

const apk = process.argv[2];
const size = fs.statSync(apk).size;
const TAIL = 4194304;
const fd = fs.openSync(apk, 'r');
const buf = Buffer.alloc(TAIL);
fs.readSync(fd, buf, 0, TAIL, size - TAIL);
fs.closeSync(fd);

const magic = Buffer.from('APK Sig Block 42');
const at = buf.lastIndexOf(magic);
if (at < 0) { console.log('no APK signing block in the last', TAIL, 'bytes'); process.exit(1); }
console.log('file size', size, 'magic at tail offset', at);

// Walk every length-prefixed ASN.1 SEQUENCE and keep the ones that parse as certificates.
const found = [];
for (let i = 0; i < buf.length - 4; i += 1) {
  if (buf[i] !== 0x30 || buf[i + 1] !== 0x82) continue;
  const len = buf.readUInt16BE(i + 2);
  if (len < 200 || len > 4096 || i + 4 + len > buf.length) continue;
  const der = buf.subarray(i, i + 4 + len);
  try {
    const cert = new crypto.X509Certificate(der);
    if (!cert.subject || !(new Date(cert.validTo).getTime() > Date.now())) continue;
    found.push({ der, cert });
    i += 4 + len - 1;
  } catch { /* not a certificate, keep walking */ }
}

console.log('certificates found:', found.length);
for (const { der, cert } of found) {
  console.log('  subject:', cert.subject.replace(/\n/g, ' / '));
  console.log('  issuer :', cert.issuer.replace(/\n/g, ' / '));
  console.log('  valid  :', cert.validFrom, '->', cert.validTo);
  console.log('  SHA1   :', crypto.createHash('sha1').update(der).digest('hex'));
  console.log('  SHA256 :', crypto.createHash('sha256').update(der).digest('hex'));
}
