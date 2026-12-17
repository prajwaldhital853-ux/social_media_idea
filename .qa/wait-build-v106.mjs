// v1.0.6 / versionCode 7, the lag pass plus the legal credit.
import { execFile } from 'node:child_process';

const ID = 'f420435d-db00-4c8a-92eb-1230a55bdaf2';
const DEAD = ['finished', 'errored', 'failed', 'canceled'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const read = () => new Promise(resolve => {
  execFile('eas', ['build:view', ID],
    { cwd: 'D:/social_medial/native', maxBuffer: 4 << 20, shell: true },
    (err, out) => resolve(String(out || '')));
});

for (let i = 0; i < 70; i++) {
  const out = await read();
  const status = (out.match(/^Status\s+(.+)$/m) || [])[1]?.trim() || 'unknown';
  const apk = (out.match(/^Application Archive URL\s+(.+)$/m) || [])[1]?.trim() || '';
  console.log(new Date().toISOString(), status, apk);
  if (DEAD.includes(status)) {
    console.log('DONE');
    process.exit(0);
  }
  await sleep(90000);
}
console.log('DONE timeout');
