/**
 * The card's side badge, as the owner re-specified it: a grey square with the wordmark
 * in its own colours. Replaces the wide lockup that rode the card as a big picture, and
 * the white plate that answered for the large icon before it. One file, two homes: the
 * site hosts it for the push payload, and the app bundle keeps it as the manifest large
 * icon for the card the library draws.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const LOCKUP = 'D:/social_medial/native/assets/logo.png';
const OUT = 'D:/social_medial';
const SIZE = 384;

const b64 = (file) => fs.readFileSync(file).toString('base64');
const lockupUri = `data:image/png;base64,${b64(LOCKUP)}`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage();
const result = await page.evaluate(async (lockup, SIZE) => {
  const load = (src) => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
  const lockupImg = await load(lockup);

  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';

  x.fillStyle = '#8C8C8C';
  x.beginPath();
  x.roundRect(0, 0, SIZE, SIZE, Math.round(SIZE * 0.14));
  x.fill();

  const width = Math.round(SIZE * 0.86);
  const height = Math.round(width / (lockupImg.width / lockupImg.height));
  x.drawImage(lockupImg, Math.round((SIZE - width) / 2), Math.round((SIZE - height) / 2), width, height);

  const preview = document.createElement('canvas');
  preview.width = (SIZE + 40) * 3; preview.height = SIZE + 40;
  const p = preview.getContext('2d');
  p.fillStyle = '#FFFFFF'; p.fillRect(0, 0, SIZE + 40, SIZE + 40);
  p.fillStyle = '#1B1D21'; p.fillRect(SIZE + 40, 0, SIZE + 40, SIZE + 40);
  p.fillStyle = '#2A2C31'; p.fillRect((SIZE + 40) * 2, 0, SIZE + 40, SIZE + 40);
  p.drawImage(c, 20, 20, SIZE, SIZE);
  p.drawImage(c, SIZE + 60, 20, SIZE, SIZE);
  p.drawImage(c, (SIZE + 40) * 2 + 20, 20, 64, 64);
  p.drawImage(c, (SIZE + 40) * 2 + 100, 20, 44, 44);

  return {
    badge: c.toDataURL('image/png'),
    preview: preview.toDataURL('image/png'),
    drawn: { width, height },
  };
}, lockupUri, SIZE);
await browser.close();

fs.writeFileSync(path.join(OUT, 'public/notification-badge.png'), Buffer.from(result.badge.split(',')[1], 'base64'));
fs.writeFileSync(path.join(OUT, 'native/assets/notification-large.png'), Buffer.from(result.badge.split(',')[1], 'base64'));
fs.writeFileSync('D:/social_medial/.qa/notibadge-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
console.log(JSON.stringify(result.drawn));
for (const f of ['public/notification-badge.png', 'native/assets/notification-large.png']) {
  console.log(f, fs.statSync(path.join(OUT, f)).size + 'B');
}
