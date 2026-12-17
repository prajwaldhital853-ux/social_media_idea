// The APK build takes ~40 minutes and the chat must not end before it lands.
// One background process does the waiting; eas-cli has no "wait for build" command,
// so it re-reads the list until the row leaves the queue.
import { execFile } from 'node:child_process';

const ID = '1c3a5914-01cd-4d99-9402-87cf945c1217';
const DEAD = ['finished', 'errored', 'failed', 'canceled'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const read = () => new Promise(resolve => {
  execFile('eas', ['build:list', '--platform', 'android', '--limit', '1', '--non-interactive'],
    { cwd: 'D:/social_medial/native', maxBuffer: 4 << 20, shell: true },
    (err, out) => resolve(String(out || '')));
});

for (let i = 0; i < 70; i++) {
  const out = await read();
  const status = (out.match(/^Status\s+(.+)$/m) || [])[1]?.trim() || 'unknown';
  const apk = (out.match(/^Application Archive URL\s+(.+)$/m) || [])[1]?.trim() || '';
  console.log(new Date().toISOString(), ID.slice(0, 8), status, apk);
  if (DEAD.includes(status)) {
    console.log('DONE');
    process.exit(0);
  }
  await sleep(90000);
}
console.log('DONE timeout');
