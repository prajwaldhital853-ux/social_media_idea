/**
 * Scratch probe for the four console complaints: the rail losing its scroll, an
 * eye icon that expands in place, the member case file, and the warning that
 * answers 500. Reads only what a person would see.
 *
 *   node .qa/admin_case_probe.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.ADMIN_CONSOLE_ORIGIN || 'http://localhost:3002';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SECRET = JSON.parse(fs.readFileSync('admin/qa/shots/secrets.json', 'utf8')).sita;
const PASSWORD = 'exposing-demo-1';
const nap = ms => new Promise(r => setTimeout(r, ms));

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(text) {
  let bits = 0, value = 0; const bytes = [];
  for (const c of text.toUpperCase().replace(/=+$/, '')) {
    const i = B32.indexOf(c); value = (value << 5) | i; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function totp(secret, at = Date.now()) {
  const step = Math.floor(at / 1000 / 30);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 4294967296), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const d = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const o = d[19] & 0x0f;
  const bin = ((d[o] & 0x7f) << 24 | d[o + 1] << 16 | d[o + 2] << 8 | d[o + 3]) >>> 0;
  return String(bin % 1000000).padStart(6, '0');
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--lang=en-US', '--force-device-scale-factor=1'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

const seen = [];
page.on('dialog', async d => { seen.push(`native ${d.type()}: ${d.message()}`); await d.dismiss(); });
const calls = [];
page.on('response', async r => {
  if (!/\/api\/admin\//.test(r.url())) return;
  if (r.request().method() === 'GET') return;
  calls.push({ url: r.url().replace(BASE, ''), status: r.status(), body: (await r.text().catch(() => '')).slice(0, 220) });
});

const where = () => page.evaluate(() => ({
  path: location.pathname + location.search,
  inConsole: !!document.querySelector('.side-signout'),
  atDoor: !!document.querySelector('input[autocomplete="username"]'),
}));

// ---- sign in -------------------------------------------------------------
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 60; i++) {
  const w = await where();
  if (w.inConsole) { await page.click('.side-signout'); await nap(800); }
  if (w.atDoor) break;
  await nap(250);
}
await page.type('input[autocomplete="username"]', 'sita');
await page.type('input[type="password"]', PASSWORD);
await page.click('button[type="submit"]');
await page.waitForSelector('.qr-manual code, input[autocomplete="one-time-code"]', { timeout: 40000 });
if (await page.$('input[autocomplete="one-time-code"]')) {
  await page.type('input[autocomplete="one-time-code"]', totp(SECRET));
  await page.click('button[type="submit"]');
}
await page.waitForSelector('.side-nav', { timeout: 40000 });
console.log('signed in at', (await where()).path);

// ---- 1. the rail keeps its scroll ---------------------------------------
const railScroll = () => page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  return nav ? { top: nav.scrollTop, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight } : null;
});
await page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.side-nav a.side-item', { timeout: 30000 });
await nap(900);
await page.evaluate(() => { document.querySelector('.side-nav').scrollTop = 240; });
const before = await railScroll();
await page.evaluate(() => {
  const a = [...document.querySelectorAll('.side-nav a.side-item')].find(x => x.getAttribute('href') !== location.pathname);
  a.click();
});
await nap(1600);
const afterNav = await railScroll();
console.log(`RAIL  set=240 read=${before?.top} -> after nav click ${afterNav?.top} (height ${afterNav?.scrollHeight}/${afterNav?.clientHeight}) at ${(await where()).path}`);

// a second hop, and a reload, to see whether it is only the first click
await page.evaluate(() => { document.querySelector('.side-nav').scrollTop = 240; });
await page.evaluate(() => {
  const a = [...document.querySelectorAll('.side-nav a.side-item')].find(x => x.getAttribute('href') !== location.pathname);
  a.click();
});
await nap(1600);
console.log('RAIL2 second hop ->', (await railScroll())?.top);

// ---- 2. what an eye icon does -------------------------------------------
const eyeReport = async (href, selector) => {
  await page.goto(`${BASE}${href}`, { waitUntil: 'domcontentloaded' });
  await nap(1400);
  const found = await page.evaluate(sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.click();
    return { tag: el.tagName, href: el.getAttribute('href') || null, label: el.getAttribute('aria-label') };
  }, selector);
  await nap(1600);
  const shape = await page.evaluate(() => {
    const names = ['.drawer', '.sheet', '.detail', '.panel-detail', '.scrim', '.case', '.row-detail'];
    const open = names.filter(n => document.querySelector(n));
    return { path: location.pathname + location.search, open: open.join(',') || 'none', bodyOverflow: getComputedStyle(document.body).overflow };
  });
  console.log(`EYE   ${href} ${JSON.stringify(found)} -> ${shape.path} inline[${shape.open}] bodyOverflow=${shape.bodyOverflow}`);
  return shape;
};
await eyeReport('/people', 'a.iact[aria-label="Open this account"]');
await eyeReport('/coins', 'a.iact[aria-label="Open this request"]');
await eyeReport('/reports', 'a.iact[aria-label="Open this case"]');
await eyeReport('/content', 'a.iact[aria-label="Open this row"]');
await eyeReport('/access', 'a.iact[aria-label="Open this seat"]');
await eyeReport('/promotions', 'a.iact[aria-label="Open this campaign"]');

// ---- 3. the member case file --------------------------------------------
const caseShape = await page.evaluate(() => {
  const links = [...document.querySelectorAll('a[href^="/people/"]')].map(a => a.getAttribute('href'));
  return links[0] || null;
});
await page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' });
await nap(1400);
const target = await page.evaluate(() => {
  const a = [...document.querySelectorAll('a.iact[aria-label="Open this account"]')].pop();
  return a ? a.getAttribute('href') : null;
});
console.log('CASE  opening', target);
await page.goto(`${BASE}${target}`, { waitUntil: 'domcontentloaded' });
await nap(1800);
const sections = await page.evaluate(() => [...document.querySelectorAll('h2, .section-title, .panel h2')].map(h => h.textContent.trim()));
console.log('CASE  sections on the page:', JSON.stringify(sections));

// ---- 4. the warning that 500s -------------------------------------------
const victim = target.replace('/people/', '');
await page.goto(`${BASE}/people/${victim}?act=warn`, { waitUntil: 'domcontentloaded' });
await nap(1800);
const formShape = await page.evaluate(() => {
  const box = document.querySelector('textarea');
  const buttons = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(Boolean);
  return { hasTextarea: !!box, buttons: buttons.slice(-8) };
});
console.log('WARN  form:', JSON.stringify(formShape));
await page.evaluate(() => {
  const box = document.querySelector('textarea');
  const set = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  set.call(box, 'Probe: please keep the captions on your reels.');
  box.dispatchEvent(new Event('input', { bubbles: true }));
});
await nap(500);
const clicked = await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => /Confirm — Private warning|Private warning/.test(x.textContent));
  if (!b) return null;
  b.click();
  return b.textContent.trim();
});
console.log('WARN  clicked:', clicked);
await nap(6000);
console.log('WARN  writes:', JSON.stringify(calls, null, 1));
const screen = await page.evaluate(() => {
  const err = document.querySelector('.prompt-error, .error, .banner-bad, [class*=error]');
  return { error: err ? err.textContent.trim().slice(0, 160) : null, path: location.pathname + location.search };
});
console.log('WARN  screen:', JSON.stringify(screen));
console.log('NATIVE confirms seen:', JSON.stringify(seen));

await browser.close();
