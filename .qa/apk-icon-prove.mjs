/**
 * Did the red-free mark actually get into the APK?
 *
 * A preview build shortens every resource name (`res/3V.png`), so the bell's art cannot be
 * found by looking for `notification-large.png`. It is found by shape instead: every 192x192
 * and 108x108 png in the archive is decoded and compared, pixel for pixel, against the two
 * files `.qa/notificon.mjs` writes. The optimizer that runs at build time is lossless, so a
 * shipped copy must match exactly, and the red count is what the owner asked about.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const SOURCES = {
  large: 'D:/social_medial/native/assets/notification-large.png',
  small: 'D:/social_medial/native/assets/notification-icon.png',
};
const CANDIDATE_DIR = 'D:/Temp/apk/out';

const read = (p) => ({ file: path.basename(p), b64: fs.readFileSync(p).toString('base64') });
const sources = Object.fromEntries(Object.entries(SOURCES).map(([k, p]) => [k, read(p)]));
const candidates = fs.readdirSync(CANDIDATE_DIR).filter(f => f.endsWith('.png')).map(f => read(path.join(CANDIDATE_DIR, f)));

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage();
await page.goto('about:blank');

const report = await page.evaluate(async (src, cands) => {
  const load = async (b64) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    return { w: img.naturalWidth, h: img.naturalHeight, data: x.getImageData(0, 0, c.width, c.height).data };
  };
  const stats = (im) => {
    let red = 0; let opaque = 0;
    for (let i = 0; i < im.data.length; i += 4) {
      const [r, g, b, a] = [im.data[i], im.data[i + 1], im.data[i + 2], im.data[i + 3]];
      if (a > 8) opaque += 1;
      if (r > 120 && r > g * 1.6 && r > b * 1.6) red += 1;
    }
    return { w: im.w, h: im.h, red, opaque };
  };
  const diff = (a, b) => {
    if (a.length !== b.length) return -1;
    let d = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) d += 1;
    return d;
  };
  const s = {};
  for (const [k, v] of Object.entries(src)) s[k] = await load(v.b64);
  const out = { sources: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, stats(v)])), candidates: [] };
  for (const c of cands) {
    const im = await load(c.b64);
    const st = stats(im);
    out.candidates.push({
      file: c.file,
      ...st,
      vs_large: s.large ? diff(im.data, s.large.data) : null,
      vs_small: s.small ? diff(im.data, s.small.data) : null,
    });
  }
  return out;
}, sources, candidates);

await browser.close();

console.log('source of truth:');
for (const [k, v] of Object.entries(report.sources)) console.log(`  ${k}: ${v.w}x${v.h} red=${v.red} opaque=${v.opaque}`);
console.log('\napk candidates:');
for (const c of report.candidates) {
  console.log(`  ${c.file} ${c.w}x${c.h} red=${c.red} opaque=${c.opaque} diffVsLarge=${c.vs_large} diffVsSmall=${c.vs_small}`);
}
