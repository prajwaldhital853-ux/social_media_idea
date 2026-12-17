/**
 * When does the bot-check card actually paint on the live login page?
 *
 * The complaint was that the card arrives late and shifts the form. Resource timings answer
 * both halves: when the site key landed, when Cloudflare's library landed, when its iframe
 * appeared, and whether the button underneath moved while that happened.
 */
import { spawn } from 'node:child_process';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const profile = `D:/Temp/cdp-t-${Date.now()}`;
const url = process.argv[2] || 'https://exposing.online/login';
const wait = ms => new Promise(r => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1280,900', '--no-first-run', '--no-default-browser-check',
  '--remote-allow-origins=*', 'about:blank',
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch { /* not up yet */ }
  await wait(300);
}
if (!target) { console.log('NO DEVTOOLS ENDPOINT'); chrome.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws failed')); });
let next = 1;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise(res => {
  const id = next++;
  pending.set(id, res);
  ws.send(JSON.stringify({ id, method, params }));
});
const hit = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true });
  return r.result ? r.result.result.value : `ERR ${JSON.stringify(r.error)}`;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });

// Watch the card from the moment the page starts painting, so the shift is seen rather than
// guessed at.
const frames = [];
for (let i = 0; i < 24; i++) {
  await wait(500);
  const raw = await hit(`(() => {
    const box = document.querySelector('.turnstile');
    const sub = document.querySelector('.login-submit');
    const iframe = box ? box.querySelector('iframe') : null;
    return JSON.stringify({
      t: Math.round(performance.now()),
      boxH: box ? Math.round(box.getBoundingClientRect().height) : -1,
      subY: sub ? Math.round(sub.getBoundingClientRect().top) : -1,
      frame: iframe ? Math.round(iframe.getBoundingClientRect().height) : 0,
    });
  })()`);
  frames.push(JSON.parse(raw));
}

const res = await hit(`JSON.stringify(performance.getEntriesByType('resource')
  .filter(r => /api\\/meta|challenges\\.cloudflare|turnstile/.test(r.name))
  .map(r => ({ name: r.name.slice(0, 92), start: Math.round(r.startTime), end: Math.round(r.responseEnd) })))`);

console.log('PAINT LOG (t ms, box height, submit button top, widget iframe height)');
console.log(frames.map(f => `  ${String(f.t).padStart(6)}  box=${String(f.boxH).padStart(3)}  submitY=${String(f.subY).padStart(4)}  iframe=${f.frame}`).join('\n'));
console.log('MOVES', frames.filter((f, i) => i && f.subY !== frames[i - 1].subY)
  .map(f => `submit moved to ${f.subY} at ${f.t}ms`).join(' | ') || 'none');
console.log('RESOURCE TIMINGS');
console.log(JSON.parse(res).map(r => `  ${r.name}  start=${r.start} end=${r.end}`).join('\n') || '  (none)');

ws.close();
chrome.kill();
