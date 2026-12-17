/** appPath, run straight off the source, so the map is the one that ships. */
import fs from 'node:fs';

const src = fs.readFileSync('D:/social_medial/native/lib/chat.ts', 'utf8');
const start = src.indexOf('const OURS = API_BASE');
const end = src.indexOf('export const linkOf');
const body = src.slice(start, end)
  .replace(/export /g, '')
  .replace(/:\s*(string \| null|string|boolean)/g, '');

const API_BASE = 'https://exposing.online';
// eslint-disable-next-line no-new-func
const run = new Function('API_BASE', `${body}; return appPath;`)(API_BASE);

const cases = [
  ['https://exposing.online/u/prajwal', '/u/prajwal'],
  ['https://exposing.online/u/prajwal/followers', '/u/prajwal/followers'],
  ['https://exposing.online/post/42', '/post/42'],
  ['https://exposing.online/video/123-0', '/video?reel=123-0'],
  ['https://exposing.online/marketplace/7', '/marketplace/7'],
  ['https://exposing.online/marketplace', '/marketplace'],
  ['https://exposing.online/messages/g/12', '/messages/g/12'],
  ['https://exposing.online/messages/sita', '/messages/sita'],
  ['https://exposing.online/notifications', '/notifications'],
  ['https://exposing.online/legal/terms', '/legal/terms'],
  ['https://exposing.online/search?q=tea', '/search?q=tea'],
  ['https://exposing.online/', '/feed'],
  ['https://www.exposing.online/post/9', '/post/9'],
  ['https://exposing.online/u/nir%20aj', '/u/nir%20aj'],
  ['https://evil.example/post/9', null],
  ['https://exposing.online/admin/users', null],
  ['https://exposing.online/messages/g', '/messages'],
];

let bad = 0;
for (const [url, want] of cases) {
  const got = run(url);
  if (got !== want) { bad += 1; console.log(`MISS ${url}\n  want ${want}\n  got  ${got}`); }
}
console.log(bad ? `${bad} of ${cases.length} wrong` : `all ${cases.length} map as intended`);
