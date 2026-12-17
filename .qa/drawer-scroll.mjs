// Reproduces the drawer-scroll complaint: sign in, scroll the rail to the
// bottom, click a low row, and report where the rail sits on the next screen.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3002';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.resolve('admin/qa/shots');
const SECRETS = path.join(OUT, 'secrets.json');
const secrets = fs.existsSync(SECRETS) ? JSON.parse(fs.readFileSync(SECRETS, 'utf8')) : {};
const PASSWORD = 'exposing-demo-1';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secret, at = Date.now()) {
  let bits = 0, value = 0;
  const bytes = [];
  for (const ch of secret.toUpperCase().replace(/=+$/, '').replace(/\s/g, '')) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('not base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Math.floor(at / 30000);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}
const nap = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--window-size=1440,900'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('input[autocomplete="email"]', { timeout: 60000 });
await page.type('input[autocomplete="email"]', 'sita@demo.test');
await page.type('input[type="password"]', PASSWORD);
await page.click('button[type="submit"]');
await page.waitForSelector('.qr-manual code, input[autocomplete="one-time-code"]', { timeout: 40000 });

let secret = secrets.sita || null;
if (await page.$('.qr-manual code')) {
  secret = await page.$eval('.qr-manual code', n => n.textContent.trim());
  secrets.sita = secret;
  fs.writeFileSync(SECRETS, JSON.stringify(secrets, null, 2));
  await page.type('input[autocomplete="one-time-code"]', totp(secret));
} else {
  await page.type('input[autocomplete="one-time-code"]', totp(secret));
}
await page.click('button[type="submit"]');

// First sign-in prints the recovery sheet; an enrolled seat lands straight in.
try {
  await page.waitForSelector('.codes-actions button', { timeout: 12000 });
  const buttons = await page.$$('.codes-actions button');
  for (const b of buttons) {
    const label = await b.evaluate(n => n.textContent);
    if (label.toLowerCase().includes('saved')) { await b.click(); break; }
  }
} catch { /* already enrolled */ }

await page.waitForSelector('.side-nav', { timeout: 40000 });
await nap(1200);

const before = await page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  return { top: nav.scrollTop, full: nav.scrollHeight, view: nav.clientHeight,
           url: location.pathname, rows: nav.querySelectorAll('.side-item').length };
});
console.log('before:', JSON.stringify(before));

await page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  nav.scrollTop = nav.scrollHeight;
});
await nap(300);
const scrolled = await page.evaluate(() => document.querySelector('.side-nav').scrollTop);
console.log('scrolled to:', scrolled);

// Click the bottom-most drawer row, the way a seat working down the list would.
const clicked = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.side-item')];
  const last = rows[rows.length - 1];
  const label = last.querySelector('.side-item-label')?.textContent || '';
  last.click();
  return label;
});
console.log('clicked:', clicked);

await page.waitForFunction(old => location.pathname !== old, { timeout: 30000 }, before.url);
await nap(1500);
const after = await page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  return { top: nav ? nav.scrollTop : null, full: nav ? nav.scrollHeight : null,
           url: location.pathname, rows: nav ? nav.querySelectorAll('.side-item').length : 0 };
});
console.log('after:', JSON.stringify(after));
console.log(after.top > 200 ? 'RAIL KEPT ITS PLACE' : 'RAIL JUMPED TO TOP');

// The phone rail is a sideways strip: scroll it to its right edge and click the
// last row there, the way a seat on a phone works down the same list.
await page.setViewport({ width: 430, height: 800 });
await nap(600);
await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.side-item')];
  rows[0].click();
});
await page.waitForFunction(old => location.pathname !== old, { timeout: 30000 }, '/me');
await nap(1200);
const phoneBefore = await page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  nav.scrollLeft = nav.scrollWidth;
  return { left: nav.scrollLeft, wide: nav.scrollWidth, url: location.pathname };
});
await nap(300);
console.log('phone scrolled to:', phoneBefore.left);
const phoneClicked = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('.side-item')];
  const last = rows[rows.length - 1];
  const label = last.querySelector('.side-item-label')?.textContent || '';
  last.click();
  return label;
});
console.log('phone clicked:', phoneClicked);
await page.waitForFunction(old => location.pathname !== old, { timeout: 30000 }, phoneBefore.url);
await nap(1500);
const phoneAfter = await page.evaluate(() => {
  const nav = document.querySelector('.side-nav');
  return { left: nav ? nav.scrollLeft : null, wide: nav ? nav.scrollWidth : null,
           top: nav ? nav.scrollTop : null, url: location.pathname };
});
console.log('phone after:', JSON.stringify(phoneAfter));
console.log(phoneAfter.left > 200 ? 'PHONE RAIL KEPT ITS PLACE' : 'PHONE RAIL JUMPED TO THE LEFT EDGE');

await browser.close();
