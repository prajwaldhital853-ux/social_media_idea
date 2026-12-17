/**
 * Press the live site's Google chip twice: once the moment it is painted, before the bot
 * card has answered, and once after the tick. The first press must reach nothing at Google;
 * the second must open the chooser. That is the whole question the hold has to answer.
 *
 * HEADED=1 runs a real window off-screen: Cloudflare will not solve its challenge inside a
 * headless browser, and the release half of this test needs an answer to arrive.
 */
import { spawn } from 'node:child_process';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const profile = `D:/Temp/cdp-h-${Date.now()}`;
const url = process.argv[2] || 'https://exposing.online/login';
const headed = !!process.env.HEADED;

const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, [
  ...(headed ? [] : ['--headless=new']),
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1280,900', '--window-position=-2400,-2400',
  '--no-first-run', '--no-default-browser-check',
  '--remote-allow-origins=*', '--disable-popup-blocking', 'about:blank',
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch { /* the socket is not listening yet */ }
  await wait(300);
}
if (!target) { console.log('NO DEVTOOLS ENDPOINT'); chrome.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws failed')); });

let next = 1;
const pending = new Map();
const net = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Network.requestWillBeSent') net.push(m.params.request.url);
};
const send = (method, params = {}) => new Promise(res => {
  const id = next++;
  pending.set(id, m => res(m.result ? { ok: true, ...m.result } : { ok: false, error: m.error }));
  ws.send(JSON.stringify({ id, method, params }));
});
const hit = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.ok ? r.result.value : `EVAL ERROR ${JSON.stringify(r.error)}`;
};

const look = `(() => {
  const w = document.querySelector('.gbtn');
  const f = [...document.querySelectorAll('.gbtn-box iframe')].sort((a, b) =>
    b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
  const box = document.querySelector('.turnstile');
  const input = box ? box.querySelector('input') : null;
  const s = w ? getComputedStyle(w) : null;
  const r = f ? f.getBoundingClientRect() : null;
  return JSON.stringify({
    held: !!w && String(w.className).indexOf('gbtn-held') >= 0,
    pointerEvents: s ? s.pointerEvents : 'no chip',
    opacity: s ? s.opacity : 'no chip',
    chipRect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null,
    cardToken: input && input.value ? input.value.slice(0, 14) : '',
    notice: (document.querySelector('.auth-notice') || {}).innerText || '',
    hitTarget: r ? (() => { const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return t ? t.tagName + '.' + String(t.className || '').slice(0, 26) : 'none'; })() : 'no chip',
  });
})()`;

const press = async () => {
  const raw = await hit(`(() => { const best = [...document.querySelectorAll('.gbtn-box iframe')]
      .map(f => f.getBoundingClientRect()).filter(r => r.width > 40 && r.height > 20)
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!best) return '{}';
    return JSON.stringify({ x: best.left + best.width / 2, y: best.top + best.height / 2 }); })()`);
  const b = JSON.parse(raw);
  if (!b.x) return console.log('  (no drawn chip to press)');
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type, x: b.x, y: b.y, button: 'left', clickCount: 1,
      ...(type === 'mousePressed' || type === 'mouseReleased' ? { buttons: 1 } : {}),
    });
  }
  console.log(`  pressed at ${Math.round(b.x)},${Math.round(b.y)}`);
};
const calls = () => net.filter(u => /accounts\.google\.com/.test(u)).length;

await send('Network.enable');
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });

for (let i = 0; i < 6; i++) {
  await wait(1500);
  console.log(`t=${1500 * (i + 1)}ms`, await hit(look));
}

console.log('\nPRESS 1 (early)');
const before = calls();
await press();
await wait(3000);
console.log('  accounts.google.com requests caused by press 1:', calls() - before);
console.log('  state:', await hit(look));

for (let i = 0; i < 25; i++) {
  const s = JSON.parse(await hit(look));
  if (!s.held) break;
  await wait(1000);
}
console.log('\nAFTER THE TICK', await hit(look));

const before2 = calls();
console.log('PRESS 2 (released)');
await press();
await wait(4000);
console.log('  accounts.google.com requests caused by press 2:', calls() - before2);
console.log(net.filter(u => /accounts\.google\.com/.test(u)).slice(-5).map(u => '  ' + u.slice(0, 118)).join('\n'));

ws.close();
chrome.kill();
