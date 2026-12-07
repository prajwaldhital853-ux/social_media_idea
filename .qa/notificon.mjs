/**
 * The card's mark, cut from the brand's own art.
 *
 * Two files, two different sources, because the two places want different things.
 *
 * The status bar glyph comes from `public/exposing-icon.png` and Android keeps only its
 * alpha: it flat-tints the whole file, so a coloured picture there becomes a silhouette
 * of whatever the phone decides is bright. Reading luminance as alpha is what keeps the
 * real shape — the dark field falls away, the eye and its lid stay.
 *
 * The card's square is the whole wordmark in its own colours (`native/assets/logo.png`).
 * The owner asked for the real logo on the notification rather than the eye in greyscale,
 * and a large icon is the one place Android lets a colour through untouched. It is
 * letterboxed inside the circle a launcher masks it into, so the red E and the trailing
 * g survive a round cutout.
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const MARK = 'D:/social_medial/public/exposing-icon.png';
const LOCKUP = 'D:/social_medial/native/assets/logo.png';
const OUT = 'D:/social_medial/native/assets';
const SMALL = 108;
const LARGE = 192;

const b64 = (file) => fs.readFileSync(file).toString('base64');
const markUri = `data:image/png;base64,${b64(MARK)}`;
const lockupUri = `data:image/png;base64,${b64(LOCKUP)}`;

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage();
const result = await page.evaluate(async (mark, lockup, SMALL, LARGE) => {
  const load = (src) => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
  const [markImg, lockupImg] = await Promise.all([load(mark), load(lockup)]);

  const square = (size) => {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    return { canvas: c, ctx: x };
  };

  // The status bar glyph.
  const small = square(SMALL);
  small.ctx.drawImage(markImg, 0, 0, SMALL, SMALL);
  const body = small.ctx.getImageData(0, 0, SMALL, SMALL);
  const px = body.data;
  for (let i = 0; i < px.length; i += 4) {
    const bright = Math.max(px[i], px[i + 1], px[i + 2]) / 255;
    px[i] = 255; px[i + 1] = 255; px[i + 2] = 255;
    px[i + 3] = Math.round(Math.min(1, Math.max(0, (bright - 0.28) / 0.72)) * 255);
  }
  small.ctx.putImageData(body, 0, 0);

  // The card's square: the wordmark whole and in its own colours. It sits on a white
  // plate because the lockup is drawn for a light page, and a shade is dark half the
  // time. A plate reads on both, and the sibling art (white letters for a dark field)
  // would not: one file has to answer for every launcher.
  const large = square(LARGE);
  const ratio = lockupImg.width / lockupImg.height;
  const width = Math.round(LARGE * 0.8);
  const height = Math.round(width / ratio);
  const pad = Math.round(LARGE * 0.05);
  const plate = large.ctx;
  plate.fillStyle = '#FFFFFF';
  plate.beginPath();
  plate.roundRect(pad, pad, LARGE - pad * 2, LARGE - pad * 2, Math.round(LARGE * 0.16));
  plate.fill();
  plate.save();
  plate.clip();
  plate.drawImage(
    lockupImg,
    Math.round((LARGE - width) / 2),
    Math.round((LARGE - height) / 2),
    width,
    height,
  );
  plate.restore();

  const preview = document.createElement('canvas');
  preview.width = (LARGE + 40) * 3; preview.height = LARGE + 40;
  const p = preview.getContext('2d');
  p.fillStyle = '#FFFFFF'; p.fillRect(0, 0, LARGE + 40, LARGE + 40);
  p.fillStyle = '#1B1D21'; p.fillRect(LARGE + 40, 0, LARGE + 40, LARGE + 40);
  p.fillStyle = '#2A2C31'; p.fillRect((LARGE + 40) * 2, 0, LARGE + 40, LARGE + 40);
  p.drawImage(large.canvas, 20, 20, LARGE, LARGE);
  p.drawImage(large.canvas, LARGE + 60, 20, LARGE, LARGE);
  p.drawImage(small.canvas, (LARGE + 40) * 2 + 60, 50, SMALL, SMALL);

  return {
    small: small.canvas.toDataURL('image/png'),
    large: large.canvas.toDataURL('image/png'),
    preview: preview.toDataURL('image/png'),
    drawn: { width, height },
  };
}, markUri, lockupUri, SMALL, LARGE);
await browser.close();

for (const [name, key] of [['notification-icon.png', 'small'], ['notification-large.png', 'large']]) {
  fs.writeFileSync(path.join(OUT, name), Buffer.from(result[key].split(',')[1], 'base64'));
}
fs.writeFileSync('D:/social_medial/.qa/notificon-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
console.log(JSON.stringify(result.drawn));
console.log(fs.readdirSync(OUT).map(f => `${f} ${fs.statSync(path.join(OUT, f)).size}`).join('\n'));
