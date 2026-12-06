/**
 * The card's mark, cut from the brand's own art.
 *
 * Nothing here is drawn. Both files come out of `public/exposing-icon.png`, the same picture
 * the website's own web push card already paints (`public/sw.js` names it), so the phone and
 * the browser show one mark rather than two.
 *
 * The status bar glyph is the awkward half: Android keeps only the alpha of that file and
 * flat-tints the rest, so a coloured picture there becomes a silhouette of whatever the phone
 * decides is bright. Reading luminance as alpha is what keeps the real shape: the dark field
 * falls away, the eye and its lid stay.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const SRC = 'D:/social_medial/public/exposing-icon.png';
const OUT = 'D:/social_medial/native/assets';
const SMALL = 108;
const LARGE = 192;

const source = fs.readFileSync(SRC);
const uri = `data:image/png;base64,${source.toString('base64')}`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage();
const result = await page.evaluate(async (src, SMALL, LARGE) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });

  const read = (size) => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, size, size);
    return { canvas: c, ctx: x, data: x.getImageData(0, 0, size, size) };
  };

  // The status bar glyph: a square inside a circle-safe area, so the phone's own mask has
  // room to breathe around it.
  const small = read(SMALL);
  const body = small.data;
  const px = body.data;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    const bright = Math.max(r, g, b) / 255;
    px[i] = 255; px[i + 1] = 255; px[i + 2] = 255;
    px[i + 3] = Math.round(Math.min(1, Math.max(0, (bright - 0.28) / 0.72)) * 255);
  }
  small.ctx.putImageData(body, 0, 0);

  const large = read(LARGE);

  // The card's square, with the colour taken out of it. The brand art is a red iris on black,
  // and the owner asked for the notification's mark without the red, so every pixel is set to
  // its own luminance: the shape is kept exactly as drawn and nothing is left to tint.
  const flat = large.data;
  const fp = flat.data;
  for (let i = 0; i < fp.length; i += 4) {
    const lum = Math.round(0.299 * fp[i] + 0.587 * fp[i + 1] + 0.114 * fp[i + 2]);
    fp[i] = lum; fp[i + 1] = lum; fp[i + 2] = lum;
  }
  large.ctx.putImageData(flat, 0, 0);

  const preview = document.createElement('canvas');
  preview.width = LARGE * 3 + 80; preview.height = LARGE + 40;
  const p = preview.getContext('2d');
  p.fillStyle = '#FFFFFF'; p.fillRect(0, 0, LARGE + 40, LARGE + 40);
  p.fillStyle = '#1B1D21'; p.fillRect(LARGE + 40, 0, LARGE + 40, LARGE + 40);
  p.fillStyle = '#1B1D21'; p.fillRect((LARGE + 40) * 2, 0, LARGE + 40, LARGE + 40);
  p.drawImage(large.canvas, 20, 20, LARGE, LARGE);
  p.drawImage(large.canvas, LARGE + 60, 20, LARGE, LARGE);
  p.drawImage(small.canvas, (LARGE + 40) * 2 + 60, 50, SMALL, SMALL);

  return {
    small: small.canvas.toDataURL('image/png'),
    large: large.canvas.toDataURL('image/png'),
    preview: preview.toDataURL('image/png'),
  };
}, uri, SMALL, LARGE);
await browser.close();

for (const [name, key] of [['notification-icon.png', 'small'], ['notification-large.png', 'large']]) {
  fs.writeFileSync(path.join(OUT, name), Buffer.from(result[key].split(',')[1], 'base64'));
}
fs.writeFileSync('D:/social_medial/.qa/notificon-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
console.log(fs.readdirSync(OUT).map(f => `${f} ${fs.statSync(path.join(OUT, f)).size}`).join('\n'));
