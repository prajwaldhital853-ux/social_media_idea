/**
 * The card's marks, cut from the brand's own art.
 *
 * Two files, two jobs. The status bar glyph is the awkward half: Android keeps only the alpha
 * of that file and flat-tints the rest, so a coloured picture there becomes a silhouette of
 * whatever the phone decides is bright. Reading luminance as alpha is what keeps the real
 * shape, and it is cut from `public/exposing-icon.png`, the eye the website's own web push
 * card already paints (`public/sw.js` names it), so the phone and the browser show one glyph.
 *
 * The square on the card is the other half, and it was the eye crop until the owner asked for
 * the logo instead. It now comes from `public/exposing-logo.png` — the same lockup the login
 * page and the launcher icon carry — set on a white squircle with the corners cut away, which
 * is the shape the reference screenshot shows. Nothing is redrawn here: the ink is found, the
 * art is scaled once with the browser's best resampler, and the white field of the artwork
 * becomes the tile by clipping to the rounded square before drawing it.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const EYE = 'D:/social_medial/public/exposing-icon.png';
const LOGO = 'D:/social_medial/public/exposing-logo.png';
const OUT = 'D:/social_medial/native/assets';
const SMALL = 108;
const LARGE = 192;

const asUri = p => `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--force-device-scale-factor=1'],
});
const page = await browser.newPage();
const result = await page.evaluate(async (eyeUri, logoUri, SMALL, LARGE) => {
  const load = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
  const [eye, logo] = await Promise.all([load(eyeUri), load(logoUri)]);

  // The status bar glyph.
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = SMALL;
  smallCanvas.height = SMALL;
  const sx = smallCanvas.getContext('2d', { willReadFrequently: true });
  sx.imageSmoothingQuality = 'high';
  sx.drawImage(eye, 0, 0, SMALL, SMALL);
  const body = sx.getImageData(0, 0, SMALL, SMALL);
  const px = body.data;
  for (let i = 0; i < px.length; i += 4) {
    const bright = Math.max(px[i], px[i + 1], px[i + 2]) / 255;
    px[i] = 255; px[i + 1] = 255; px[i + 2] = 255;
    px[i + 3] = Math.round(Math.min(1, Math.max(0, (bright - 0.28) / 0.72)) * 255);
  }
  sx.putImageData(body, 0, 0);

  // The card's tile: the whole lockup, found by its ink and scaled down once.
  const lc = document.createElement('canvas');
  lc.width = logo.naturalWidth;
  lc.height = logo.naturalHeight;
  const lx = lc.getContext('2d', { willReadFrequently: true });
  lx.drawImage(logo, 0, 0);
  const d = lx.getImageData(0, 0, lc.width, lc.height).data;
  let minX = lc.width, minY = lc.height, maxX = 0, maxY = 0;
  for (let y = 0; y < lc.height; y++) {
    for (let i = 0; i < lc.width; i++) {
      const o = (y * lc.width + i) * 4;
      if (Math.min(d[o], d[o + 1], d[o + 2]) < 240) {
        if (i < minX) minX = i;
        if (i > maxX) maxX = i;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const cw = maxX - minX + 1, ch = maxY - minY + 1;

  const largeCanvas = document.createElement('canvas');
  largeCanvas.width = LARGE;
  largeCanvas.height = LARGE;
  const gx = largeCanvas.getContext('2d');
  const radius = Math.round(LARGE * 0.23);
  gx.beginPath();
  gx.roundRect(0, 0, LARGE, LARGE, radius);
  // Clipped before the art goes on, so the artwork's own white field is the tile and the
  // four corners stay transparent instead of turning into white squares on a dark card.
  gx.clip();
  gx.fillStyle = '#FFFFFF';
  gx.fillRect(0, 0, LARGE, LARGE);
  const fit = Math.round(LARGE * 0.84);
  const s = Math.min(fit / cw, fit / ch);
  const w = cw * s, h = ch * s;
  gx.imageSmoothingQuality = 'high';
  gx.drawImage(lc, minX, minY, cw, ch, (LARGE - w) / 2, (LARGE - h) / 2, w, h);

  const preview = document.createElement('canvas');
  preview.width = (LARGE + 40) * 3;
  preview.height = LARGE + 40;
  const p = preview.getContext('2d');
  p.fillStyle = '#FFFFFF'; p.fillRect(0, 0, LARGE + 40, LARGE + 40);
  p.fillStyle = '#1B1D21'; p.fillRect(LARGE + 40, 0, (LARGE + 40) * 2, LARGE + 40);
  p.drawImage(largeCanvas, 20, 20, LARGE, LARGE);
  p.drawImage(largeCanvas, LARGE + 60, 20, LARGE, LARGE);
  p.drawImage(smallCanvas, (LARGE + 40) * 2 + 60, 50, SMALL, SMALL);

  return {
    aspect: cw / ch,
    small: smallCanvas.toDataURL('image/png'),
    large: largeCanvas.toDataURL('image/png'),
    preview: preview.toDataURL('image/png'),
  };
}, asUri(EYE), asUri(LOGO), SMALL, LARGE);
await browser.close();

for (const [name, key] of [['notification-icon.png', 'small'], ['notification-large.png', 'large']]) {
  fs.writeFileSync(path.join(OUT, name), Buffer.from(result[key].split(',')[1], 'base64'));
}
fs.writeFileSync('D:/social_medial/.qa/notificon-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
console.log('ink aspect', result.aspect.toFixed(3));
console.log(fs.readdirSync(OUT).filter(f => f.startsWith('notification')).map(f => `${f} ${fs.statSync(path.join(OUT, f)).size}`).join('\n'));
