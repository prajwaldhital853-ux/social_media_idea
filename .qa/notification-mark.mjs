/**
 * The card's mark, rebuilt from the wordmark: grey ink on a transparent square, for
 * both the small notification icon and the large icon the Android 12+ header paints
 * top-left. The plate with the full-colour logo goes away; the owner asked for the
 * grey wordmark instead, on the card and nowhere a big picture.
 *
 * Source is the repo's own full-colour lockup. No flood fill: the same rule the
 * launcher icon follows, because the wordmark breaks through its own outline. The
 * shape is read as ink (every pixel that is not the background), near-white punches
 * holes (the dots in the letters, the highlights in the eye), and the ink is then
 * filled the plate's own grey.
 */
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const LOGO = 'D:/social_medial/native/assets/logo.png';
const OUT_ICON = 'D:/social_medial/native/assets/notification-icon.png';
const OUT_LARGE = 'D:/social_medial/native/assets/notification-large.png';

const b64 = fs.readFileSync(LOGO).toString('base64');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--force-device-scale-factor=1'],
});
const page = await browser.newPage();
const out = await page.evaluate(async logoUrl => {
  const load = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
  const logo = await load(logoUrl);

  // The grey the plate was painted with, measured off the plate asset itself and off
  // the card in the owner's screenshot, both rgb(140,140,140).
  const grey = [140, 140, 140];

  // Ink mask: 255 where the mark stands, 0 where it does not. A transparent
  // background is read straight off the alpha; a white one is read off the
  // darkness. Near-white opaque pixels (the dots in the letters, the eye's
  // highlights) are holes either way.
  const W = logo.naturalWidth, H = logo.naturalHeight;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(logo, 0, 0);
  const d = x.getImageData(0, 0, W, H).data;
  const corner = i => {
    const o = i * 4;
    return d[o + 3] > 240 && Math.min(d[o], d[o + 1], d[o + 2]) > 240;
  };
  const whiteBg = corner(0) && corner(W - 1) && corner((H - 1) * W) && corner(H * W - 1);
  const ink = new Uint8ClampedArray(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    const r = d[o], g = d[o + 1], b = d[o + 2], a = d[o + 3];
    if (a < 12 || Math.min(r, g, b) > 235) { ink[i] = 0; continue; }
    ink[i] = whiteBg ? 255 - Math.min(r, g, b) : a;
  }
  let minX = W, minY = H, maxX = 0, maxY = 0;
  for (let y = 0; y < H; y++) {
    for (let i = 0; i < W; i++) {
      if (ink[y * W + i] > 30) {
        if (i < minX) minX = i;
        if (i > maxX) maxX = i;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pad = Math.round(W * 0.008);
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
  const cw = maxX - minX + 1, ch = maxY - minY + 1;

  // The mask becomes the canvas's own alpha, so the one resample below carries the
  // holes (the dots in the letters, the eye's highlights) smoothly.
  const masked = x.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    masked.data[i * 4 + 3] = ink[i];
  }
  x.putImageData(masked, 0, 0);

  /** One resample from the artwork, then the grey fill, onto a square canvas. */
  const mark = (size, fill) => {
    const shape = document.createElement('canvas');
    shape.width = Math.round(cw * (size * 0.88 / cw));
    shape.height = Math.round(ch * (size * 0.88 / cw));
    const sx = shape.getContext('2d', { willReadFrequently: true });
    sx.imageSmoothingQuality = 'high';
    sx.drawImage(c, minX, minY, cw, ch, 0, 0, shape.width, shape.height);
    sx.globalCompositeOperation = 'source-in';
    sx.fillStyle = `rgb(${fill[0]},${fill[1]},${fill[2]})`;
    sx.fillRect(0, 0, shape.width, shape.height);
    const out = document.createElement('canvas');
    out.width = size; out.height = size;
    const ox = out.getContext('2d');
    const left = Math.round((size - shape.width) / 2);
    const top = Math.round((size - shape.height) / 2);
    ox.drawImage(shape, left, top);
    return out.toDataURL('image/png');
  };

  return {
    whiteBg,
    grey,
    srcSize: [W, H],
    crop: [cw, ch],
    small: mark(256, grey),
    large: mark(384, grey),
  };
}, `data:image/png;base64,${b64}`);
await browser.close();

fs.writeFileSync(OUT_ICON, Buffer.from(out.small.split(',')[1], 'base64'));
fs.writeFileSync(OUT_LARGE, Buffer.from(out.large.split(',')[1], 'base64'));
console.log(JSON.stringify({ whiteBg: out.whiteBg, grey: out.grey, srcSize: out.srcSize, crop: out.crop }));
