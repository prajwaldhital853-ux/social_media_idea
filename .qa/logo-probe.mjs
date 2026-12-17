import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const SRC = 'D:/social_medial/native/assets/icon.png';
const dataUri = `data:image/png;base64,${fs.readFileSync(SRC).toString('base64')}`;
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage();
const out = await page.evaluate(async (uri) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = uri; });
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const ink = (i) => {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (a < 24) return false;
    return !(r > 235 && g > 235 && b > 235);
  };
  const rows = [], cols = [];
  for (let y = 0; y < c.height; y++) rows.push(0);
  for (let xx = 0; xx < c.width; xx++) cols.push(0);
  for (let y = 0; y < c.height; y++) {
    for (let xx = 0; xx < c.width; xx++) {
      if (ink((y * c.width + xx) * 4)) { rows[y]++; cols[xx]++; }
    }
  }
  const band = (arr) => {
    const runs = [];
    let start = -1;
    for (let i = 0; i < arr.length; i++) {
      const on = arr[i] > 2;
      if (on && start < 0) start = i;
      if (!on && start >= 0) { runs.push([start, i - 1]); start = -1; }
    }
    if (start >= 0) runs.push([start, arr.length - 1]);
    return runs.filter(([a, b]) => b - a > 4);
  };
  return { w: c.width, h: c.height, rowBands: band(rows), colBands: band(cols) };
}, dataUri);
console.log(JSON.stringify(out, null, 1));
await browser.close();
