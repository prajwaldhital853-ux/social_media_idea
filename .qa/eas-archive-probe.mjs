// Runs the real eas-cli copier over the repo into a temp folder, so the archive
// contents are proven before a build is submitted.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require2 = createRequire('C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/package.json');
const local = require2('C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/build/vcs/local.js');

const dst = path.join(os.tmpdir(), 'eas-archive-probe-' + Date.now());
fs.mkdirSync(dst, { recursive: true });
await local.makeShallowCopyAsync('D:/social_medial', dst);

const walk = (dir, base = '') => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), rel);
    else files.push(rel);
  }
};
const files = [];
walk(dst);
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(dst, f)).size, 0);
console.log('files', files.length, 'bytes', bytes);
console.log('top level:', [...new Set(files.map((f) => f.split('/')[0]))].join(' '));
for (const want of ['native/package.json', 'native/google-services.json', 'native/app.json', 'native/app/_layout.tsx', 'native/lib/push.ts', 'native/assets/icon.png', 'native/eas.json'])
  console.log(files.includes(want) ? 'IN ARCHIVE ' : 'MISSING    ', want);
for (const bad of ['backend', 'admin', 'app', 'mobile', 'branding', '.qa', 'node_modules', 'h4.html', 'package.json'])
  console.log(files.some((f) => f === bad || f.startsWith(bad + '/')) ? 'LEAKED     ' : 'excluded   ', bad);
const leaks = files.filter((f) => /\.p8$|GoogleService-Info\.plist$|node_modules|\.expo\//.test(f));
console.log('secret leaks:', leaks.length, leaks.slice(0, 5).join(' '));
console.log('probe dir kept at', dst);
