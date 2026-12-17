/**
 * Click the live site's Google button in a real Chrome with a real viewport and
 * report what the press actually does: what sits under the pointer, whether the
 * iframe drew a pill, and which Google endpoints the click reached.
 */
import { spawn } from 'node:child_process';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const profile = `D:/Temp/cdp-g-${Date.now()}`;
const url = process.argv[2] || 'https://exposing.online/login';

const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1280,900', '--no-first-run', '--no-default-browser-check',
  '--remote-allow-origins=*', '--disable-popup-blocking', 'about:blank',
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch { /* the socket file is not up yet */ }
  await wait(300);
}
if (!target) { console.log('NO DEVTOOLS ENDPOINT'); chrome.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws failed')); });

let next = 1;
const pending = new Map();
const console_ = [];
const net = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Log.entryAdded') console_.push(`${m.params.entry.level}: ${m.params.entry.text}`.slice(0, 220));
  if (m.method === 'Runtime.consoleAPICalled') console_.push(`${m.params.type}: ${(m.params.args || []).map(a => a.value ?? a.description ?? a.type).join(' ')}`.slice(0, 220));
  if (m.method === 'Network.requestWillBeSent') net.push(m.params.request.url);
};
const send = (method, params = {}) => new Promise(res => {
  const id = next++;
  pending.set(id, m => res(m.result ? { ok: true, ...m.result } : { ok: false, error: m.error }));
  ws.send(JSON.stringify({ id, method, params }));
});
const hit = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.ok ? r.result.value : `EVAL ERROR ${JSON.stringify(r.error)}`;
};

await send('Log.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await wait(7000);

const probe = `(() => {
  const f = document.querySelector('.gbtn-box iframe');
  if (!f) return JSON.stringify({ iframe: false, body: document.body.innerText.slice(0, 260) });
  const r = f.getBoundingClientRect();
  const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
  const top = document.elementFromPoint(cx, cy);
  return JSON.stringify({
    iframe: true, rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
    cx, cy,
    topmost: top ? (top.tagName + '#' + top.id + '.' + (top.className || '').toString().slice(0, 40) + (top.src ? ' src=' + top.src.slice(0, 60) : '')) : 'none',
    frameStack: (() => { try { return document.elementsFromPoint(cx, cy).slice(0, 4).map(x => x.tagName + (x.className ? '.' + String(x.className).slice(0, 26) : '')); } catch (e) { return []; } })(),
    innerWidth: window.innerWidth, hidden: document.hidden,
  });
})()`;

console.log('BEFORE CLICK', await hit(probe));

const box = JSON.parse(await hit(`(() => { const f = document.querySelector('.gbtn-box iframe'); if (!f) return '{}'; const r = f.getBoundingClientRect(); return JSON.stringify({x: r.left + r.width/2, y: r.top + r.height/2, w: r.width, h: r.height}); })()`));
if (box.w > 0 && box.h > 0) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1,
      ...(type === 'mousePressed' || type === 'mouseReleased' ? { buttons: 1 } : {}) });
  }
  console.log('dispatched a real click at', Math.round(box.x), Math.round(box.y));
} else {
  console.log('NO CLICKABLE BOX: the Google iframe has zero size in a visible viewport');
}
await wait(5000);
console.log('AFTER CLICK', await hit(probe));
console.log('google-ish requests after the click:');
console.log(net.filter(u => /accounts\.google\.com/.test(u)).map(u => '  ' + u.slice(0, 130)).join('\n') || '  (none)');
console.log('console:');
console.log(console_.slice(-25).map(l => '  ' + l).join('\n') || '  (empty)');

ws.close();
chrome.kill();
