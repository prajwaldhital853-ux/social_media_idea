/**
 * The bell's own mark, drawn rather than cut.
 *
 * The lockup cannot be cropped: the word breaks through the camera's own bottom stroke, so any
 * piece filter either eats a letter or leaves the camera open at the foot, which is the half icon
 * the phone showed. So the mark is redrawn here as one closed path on a 24 point grid, the way
 * Android expects a status bar glyph to be drawn, and rasterised with the strokes already white
 * on transparent.
 *
 * The preview is printed on every run so a redrawn brand shows up here as a visible shape rather
 * than as a bell with half a camera in it.
 */
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const OUT = 'D:/social_medial/native/assets';
const SIZE = 108;

// 24 point grid. One closed body with its own bump, so nothing meets in the middle as a loose end.
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24">
  <path fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round" d="M2.1 10.8a2.6 2.6 0 0 1 2.6-2.6h4.4l1.2-2.8h3.4l1.2 2.8h4.4a2.6 2.6 0 0 1 2.6 2.6v6.8a2.6 2.6 0 0 1-2.6 2.6H4.7a2.6 2.6 0 0 1-2.6-2.6Z"/>
  <circle cx="12" cy="14.2" r="3.4" fill="none" stroke="#fff" stroke-width="1.9"/>
  <circle cx="12" cy="14.2" r="0.9" fill="#fff"/>
  <circle cx="18.6" cy="11.4" r="0.95" fill="#fff"/>
</svg>`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--force-device-scale-factor=1'],
});
const page = await browser.newPage();
const result = await page.evaluate(async (markup, SIZE) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = `data:image/svg+xml;base64,${btoa(markup)}`; });
  const c = document.createElement('canvas');
  c.width = SIZE; c.height = SIZE;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, SIZE, SIZE);
  const row = x.getImageData(0, 0, SIZE, SIZE);
  const d = row.data;
  // The path is already drawn white, so the alpha IS the coverage Android keeps.
  let filled = 0;
  let tX0 = SIZE, tX1 = 0, tY0 = SIZE, tY1 = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const o = i * 4;
    const cover = d[o + 3];
    d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; d[o + 3] = cover;
    if (cover > 8) {
      filled++;
      const px = i % SIZE, py = (i / SIZE) | 0;
      if (px < tX0) tX0 = px; if (px > tX1) tX1 = px;
      if (py < tY0) tY0 = py; if (py > tY1) tY1 = py;
    }
  }
  x.putImageData(row, 0, 0);
  const pc = document.createElement('canvas');
  pc.width = SIZE * 3 + 60; pc.height = SIZE;
  const px = pc.getContext('2d');
  px.fillStyle = '#1b1d22';
  px.fillRect(0, 0, pc.width, pc.height);
  px.drawImage(c, 10, 0, SIZE, SIZE);
  px.drawImage(c, SIZE + 30, 0, SIZE, SIZE);
  px.drawImage(c, (SIZE + 30) * 2, 0, SIZE, SIZE);
  const small = document.createElement('canvas');
  small.width = 24; small.height = 24;
  small.getContext('2d').drawImage(c, 0, 0, 24, 24);
  return {
    box: [tX0, tY0, tX1, tY1],
    pixels: filled,
    icon: c.toDataURL('image/png'),
    preview: pc.toDataURL('image/png'),
    at24: small.toDataURL('image/png'),
  };
}, SVG, SIZE);

fs.writeFileSync(`${OUT}/notification-icon.png`, Buffer.from(result.icon.split(',')[1], 'base64'));
fs.writeFileSync('D:/social_medial/.qa/notificon-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
fs.writeFileSync('D:/social_medial/.qa/notificon-24.png', Buffer.from(result.at24.split(',')[1], 'base64'));
console.log('ink box', JSON.stringify(result.box), 'covered px', result.pixels,
  'notification-icon.png', fs.statSync(`${OUT}/notification-icon.png`).size, 'bytes');
await browser.close();
