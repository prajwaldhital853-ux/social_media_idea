/**
 * The phone's own icon, cut from the full logo.
 *
 * The launcher icon used to carry only the eye, and the owner asked for the whole mark
 * instead: the camera, the word and the swoosh, the same lockup the login page already
 * shows. Nothing here redraws it. The source is a 4050px artwork, so the only work is
 * finding the ink, cropping to it, and scaling it down once with the browser's best
 * resampler. A second downscale through any other tool is where the edges would go soft.
 *
 * No flood fill: this logo's white body sits inside a stroke the wordmark deliberately
 * breaks through, and a flood that finds one of those gaps eats the camera. The artwork
 * already arrives on white and both icons are white, so the background is simply kept.
 */
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const SRC = 'C:/Users/Dell/.qoder/tmp/D--social-medial/images/d9614c7b-2c8e-43b7-8bf5-fc0d2159171e/727b160d-e6e3-4c8e-bd36-1c729c271953.png';
const OUT = 'D:/social_medial/native/assets';
const b64 = fs.readFileSync(SRC).toString('base64');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--force-device-scale-factor=1'],
});
const page = await browser.newPage();
const result = await page.evaluate(async dataUrl => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, W, H).data;

  let minX = W, minY = H, maxX = 0, maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let i = 0; i < W; i++) {
      const o = (y * W + i) * 4;
      if (Math.min(d[o], d[o + 1], d[o + 2]) < 240) {
        if (i < minX) minX = i;
        if (i > maxX) maxX = i;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pad = Math.round(W * 0.012);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
  const cw = maxX - minX + 1, ch = maxY - minY + 1;

  /** One resample, straight from the artwork to the size the icon needs. */
  const logo = (targetW) => {
    const oc = document.createElement('canvas');
    oc.width = targetW;
    oc.height = Math.round(ch * (targetW / cw));
    const ox = oc.getContext('2d');
    ox.imageSmoothingQuality = 'high';
    ox.drawImage(c, minX, minY, cw, ch, 0, 0, oc.width, oc.height);
    return oc;
  };

  const tile = (size, fit, radius) => {
    const tc = document.createElement('canvas');
    tc.width = size; tc.height = size;
    const tx = tc.getContext('2d');
    tx.fillStyle = '#ffffff';
    tx.beginPath();
    tx.roundRect(0, 0, size, size, radius);
    tx.fill();
    const art = logo(fit);
    const s = Math.min(fit / art.width, fit / art.height);
    const w = art.width * s, h = art.height * s;
    tx.imageSmoothingQuality = 'high';
    tx.drawImage(art, (size - w) / 2, (size - h) / 2, w, h);
    return tc;
  };

  // The launcher crops an adaptive icon to a 66dp circle inside its 108dp canvas, so the
  // foreground keeps the artwork to that safe zone and lets the white field run to the edge.
  return {
    aspect: cw / ch,
    icon: tile(1024, 892, 0).toDataURL('image/png'),
    adaptive: tile(1024, 624, 0).toDataURL('image/png'),
  };
}, `data:image/png;base64,${b64}`);

for (const [name, key] of [['icon.png', 'icon'], ['adaptive-icon.png', 'adaptive']]) {
  fs.writeFileSync(`${OUT}/${name}`, Buffer.from(result[key].split(',')[1], 'base64'));
}
console.log('ink aspect', result.aspect.toFixed(3));
console.log(['icon.png', 'adaptive-icon.png'].map(f => `${f} ${fs.statSync(`${OUT}/${f}`).size}`).join('\n'));
await browser.close();
