// Finds the hollow dot over the i in the logo and the stem under it.
const fs = require('fs');
const { PNG } = require('D:/social_medial/native/node_modules/pngjs');
const src = PNG.sync.read(fs.readFileSync('native/assets/logo-dark.png'));
const ink = (x, y) => src.data[(src.width * y + x) << 2] + 3 > 40 ? true : src.data[(src.width * y + x) << 2 + 3] > 40;
const rows = [];
for (let y = 250; y < 544; y += 1) {
  let first = -1;
  let last = -1;
  for (let x = 820; x <= 920; x += 1) {
    if (src.data[(src.width * y + x) << 2 | 3] > 40) { if (first < 0) first = x; last = x; }
  }
  rows.push([y, first, last]);
}
// Report only the rows where the window's ink changes shape, which is where the dot
// ends and the stem begins.
let prev = null;
for (const [y, f, l] of rows) {
  const key = `${f},${l}`;
  if (key !== prev) { console.log(y, f, l, f >= 0 ? `w=${l - f}` : ''); prev = key; }
}
console.log('image', src.width, src.height);
