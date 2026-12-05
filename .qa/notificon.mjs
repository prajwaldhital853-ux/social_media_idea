/**
 * The bell's own mark, cut by piece rather than by row.
 *
 * The lockup is one connected band of ink: the word breaks through the camera's own stroke, so
 * a horizontal cut would take the bottom off the camera. What separates them is size. The
 * camera is a handful of wide pieces; the word is eight narrow ones. So the ink is labelled into
 * pieces and the wide ones are kept.
 *
 * The piece table is printed on every run so a redrawn logo shows up here as changed numbers
 * instead of as a bell icon with half a letter in it.
 */
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const SRC = 'C:/Users/Dell/.qoder/tmp/D--social-medial/images/d9614c7b-2c8e-43b7-8bf5-fc0d2159171e/727b160d-e6e3-4c8e-bd36-1c729c271953.png';
const OUT = 'D:/social_medial/native/assets';
const SIZE = 96;
const b64 = fs.readFileSync(SRC).toString('base64');

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--force-device-scale-factor=1'],
});
const page = await browser.newPage();
const result = await page.evaluate(async (dataUrl, SIZE) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, W, H).data;
  const THRESH = 24;

  // The whole ink box first, so the labelling runs over the mark and not the canvas.
  let tX0 = W, tX1 = 0, tY0 = H, tY1 = 0;
  for (let y = 0; y < H; y++) {
    for (let i = 0; i < W; i++) {
      const o = (y * W + i) * 4;
      if (255 - Math.min(d[o], d[o + 1], d[o + 2]) > THRESH) {
        if (i < tX0) tX0 = i;
        if (i > tX1) tX1 = i;
        if (y < tY0) tY0 = y;
        if (y > tY1) tY1 = y;
      }
    }
  }
  const bw = tX1 - tX0 + 1, bh = tY1 - tY0 + 1;

  // The ink mask, in the ink box's own coordinates.
  const mask = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let i = 0; i < bw; i++) {
      const o = ((y + tY0) * W + (i + tX0)) * 4;
      mask[y * bw + i] = 255 - Math.min(d[o], d[o + 1], d[o + 2]) > THRESH ? 1 : 0;
    }
  }

  // 8-connected labelling, iterative.
  const label = new Int32Array(bw * bh).fill(-1);
  const parts = [];
  const stack = new Int32Array(bw * bh);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p] || label[p] >= 0) continue;
    const id = parts.length;
    let top = 0;
    stack[top++] = p;
    label[p] = id;
    let x0 = p % bw, x1 = x0, y0 = (p / bw) | 0, y1 = y0, n = 0;
    while (top) {
      const q = stack[--top];
      const qx = q % bw, qy = (q / bw) | 0;
      n++;
      if (qx < x0) x0 = qx; if (qx > x1) x1 = qx;
      if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = qx + dx, ny = qy + dy;
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
          const r = ny * bw + nx;
          if (mask[r] && label[r] < 0) { label[r] = id; stack[top++] = r; }
        }
      }
    }
    parts.push({ id, x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
  }
  parts.sort((a, b) => b.n - a.n);

  // The camera is the wide pieces that are also tall; a letter is short against the mark and
  // the swoosh under it is a line, which at 24dp is a smudge that shrinks everything else.
  const keep = parts.filter(p => p.w > bw * 0.18 && p.h > bh * 0.2 && p.n > 200);
  const picked = keep.length ? keep : parts.slice(0, 1);
  let mX0 = bw, mY0 = bh, mX1 = 0, mY1 = 0;
  for (const p of picked) {
    if (p.x0 < mX0) mX0 = p.x0;
    if (p.y0 < mY0) mY0 = p.y0;
    if (p.x1 > mX1) mX1 = p.x1;
    if (p.y1 > mY1) mY1 = p.y1;
  }

  /** The kept pieces only, as alpha, then one resample into the icon's box. */
  const cw = mX1 - mX0 + 1, ch = mY1 - mY0 + 1;
  const cut = new Uint8Array(cw * ch);
  for (const p of picked) {
    for (let y = p.y0; y <= p.y1; y++) {
      for (let i = p.x0; i <= p.x1; i++) {
        const q = y * bw + i;
        if (label[q] === p.id) cut[(y - mY0) * cw + (i - mX0)] = 1;
      }
    }
  }
  const src = new ImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let i = 0; i < cw; i++) {
      const o = (y * cw + i) * 4;
      if (!cut[y * cw + i]) continue;
      const s = ((y + mY0 + tY0) * W + (i + mX0 + tX0)) * 4;
      // The mark's own colour, kept: the silhouette step below turns whatever survives to white.
      src.data[o] = d[s]; src.data[o + 1] = d[s + 1]; src.data[o + 2] = d[s + 2]; src.data[o + 3] = 255;
    }
  }
  const tmp = document.createElement('canvas');
  tmp.width = cw; tmp.height = ch;
  tmp.getContext('2d').putImageData(src, 0, 0);

  const fit = Math.round(SIZE * 0.86);
  const s = Math.min(fit / cw, fit / ch);
  const dw = Math.round(cw * s), dh = Math.round(ch * s);
  const oc = document.createElement('canvas');
  oc.width = SIZE; oc.height = SIZE;
  const ox = oc.getContext('2d', { willReadFrequently: true });
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(tmp, 0, 0, cw, ch, Math.round((SIZE - dw) / 2), Math.round((SIZE - dh) / 2), dw, dh);
  const scaled = ox.getImageData(0, 0, SIZE, SIZE);
  const p2 = scaled.data;
  let filled = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const o = i * 4;
    const cover = Math.round((p2[o + 3] / 255) * (255 - Math.min(p2[o], p2[o + 1], p2[o + 2])));
    if (cover > 8) filled++;
    p2[o] = 255; p2[o + 1] = 255; p2[o + 2] = 255; p2[o + 3] = cover;
  }
  ox.putImageData(scaled, 0, 0);

  const pc = document.createElement('canvas');
  pc.width = SIZE; pc.height = SIZE * 2;
  const px = pc.getContext('2d');
  px.fillStyle = '#1b1d22';
  px.fillRect(0, 0, SIZE, SIZE * 2);
  px.drawImage(oc, 0, 0);
  px.drawImage(oc, 0, SIZE);

  return {
    art: `${W}x${H}`,
    inkBox: [tX0, tY0, tX1, tY1],
    pieces: parts.slice(0, 12).map(q => [q.w, q.h, q.n, q.y0]),
    kept: picked.map(q => [q.w, q.h, q.n]),
    markBox: [mX0 + tX0, mY0 + tY0, mX1 + tX0, mY1 + tY0],
    pixels: filled,
    icon: oc.toDataURL('image/png'),
    preview: pc.toDataURL('image/png'),
  };
}, `data:image/png;base64,${b64}`, SIZE);

fs.writeFileSync(`${OUT}/notification-icon.png`, Buffer.from(result.icon.split(',')[1], 'base64'));
fs.writeFileSync('D:/social_medial/.qa/notificon-preview.png', Buffer.from(result.preview.split(',')[1], 'base64'));
console.log('artwork', result.art, 'ink box', JSON.stringify(result.inkBox));
console.log('pieces [w,h,px,y0]', JSON.stringify(result.pieces));
console.log('kept [w,h,px]', JSON.stringify(result.kept), 'mark box', JSON.stringify(result.markBox));
console.log('covered px', result.pixels, 'notification-icon.png', fs.statSync(`${OUT}/notification-icon.png`).size, 'bytes');
await browser.close();
