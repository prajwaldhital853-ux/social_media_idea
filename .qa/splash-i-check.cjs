const fs = require('fs');
const { PNG } = require('../native/node_modules/pngjs');

const src = PNG.sync.read(fs.readFileSync('native/assets/logo-dark.png'));
const SW = src.width;
const SH = src.height;

// The splash box, and the `contain` fit it renders at.
const LOGO_W = 141;
const LOGO_H = 64;
const FIT = Math.min(LOGO_W / SW, LOGO_H / SH);
const DRAW_W = SW * FIT;
const DRAW_H = SH * FIT;
const OFF_X = (LOGO_W - DRAW_W) / 2;
const OFF_Y = (LOGO_H - DRAW_H) / 2;

const SOCKET = { x: 867.5, y: 300, d: 44 };
const DOT_X = SOCKET.x * FIT + OFF_X;
const DOT_Y = SOCKET.y * FIT + OFF_Y;
const DOT_D = SOCKET.d * FIT;
const MASK_D = DOT_D + 1.8;

const CHARCOAL = [0x10, 0x11, 0x14];
const WHITE = [255, 255, 255];

// area-average downscale into the splash box over the charcoal sheet
const out = new PNG({ width: LOGO_W, height: LOGO_H });
for (let y = 0; y < LOGO_H; y += 1) {
  for (let x = 0; x < LOGO_W; x += 1) {
    const sx = (x - OFF_X) / FIT;
    const sy = (y - OFF_Y) / FIT;
    let r = CHARCOAL[0];
    let g = CHARCOAL[1];
    let b = CHARCOAL[2];
    if (sx >= 0 && sy >= 0 && sx < SW && sy < SH) {
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const i = (iy * SW + ix) * 4;
      const a = src.data[i + 3] / 255;
      r = src.data[i] * a + CHARCOAL[0] * (1 - a);
      g = src.data[i + 1] * a + CHARCOAL[1] * (1 - a);
      b = src.data[i + 2] * a + CHARCOAL[2] * (1 - a);
    }
    const o = (y * LOGO_W + x) * 4;
    out.data[o] = Math.round(r);
    out.data[o + 1] = Math.round(g);
    out.data[o + 2] = Math.round(b);
    out.data[o + 3] = 255;
  }
}

const paint = (cx, cy, d, rgb) => {
  const x0 = Math.round(cx - d / 2);
  const x1 = Math.round(cx + d / 2);
  const y0 = Math.round(cy - d / 2);
  const y1 = Math.round(cy + d / 2);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (x < 0 || y < 0 || x >= LOGO_W || y >= LOGO_H) continue;
      const i = (y * LOGO_W + x) * 4;
      out.data[i] = rgb[0];
      out.data[i + 1] = rgb[1];
      out.data[i + 2] = rgb[2];
      out.data[i + 3] = 255;
    }
  }
};

paint(DOT_X, DOT_Y, MASK_D, CHARCOAL);
paint(DOT_X, DOT_Y, DOT_D, WHITE);

// 8x nearest-neighbour blow-up so the eye can see a 5px dot
const Z = 8;
const big = new PNG({ width: LOGO_W * Z, height: LOGO_H * Z });
for (let y = 0; y < LOGO_H * Z; y += 1) {
  for (let x = 0; x < LOGO_W * Z; x += 1) {
    const i = (Math.floor(y / Z) * LOGO_W + Math.floor(x / Z)) * 4;
    const o = (y * LOGO_W * Z + x) * 4;
    big.data[o] = out.data[i];
    big.data[o + 1] = out.data[i + 1];
    big.data[o + 2] = out.data[i + 2];
    big.data[o + 3] = 255;
  }
}
fs.writeFileSync('.qa/splash-i-check.png', PNG.sync.write(big));

console.log('FIT', FIT.toFixed(5), 'draw', DRAW_W.toFixed(2), DRAW_H.toFixed(2), 'off', OFF_X.toFixed(2), OFF_Y.toFixed(2));
console.log('DOT x', DOT_X.toFixed(2), 'y', DOT_Y.toFixed(2), 'd', DOT_D.toFixed(2), 'mask', MASK_D.toFixed(2));
console.log('mask rows y', Math.round(DOT_Y - MASK_D / 2), '..', Math.round(DOT_Y + MASK_D / 2));
console.log('stem top at render y', (333 * FIT + OFF_Y).toFixed(2));
console.log('wrote .qa/splash-i-check.png');
