// Crops a window out of the logo PNG and scales it, so the i-dot socket can be measured.
const fs = require('fs');
const { PNG } = require('D:/social_medial/native/node_modules/pngjs');

const src = PNG.sync.read(fs.readFileSync('native/assets/logo-dark.png'));
const [x0, y0, x1, y1, scale] = process.argv.slice(2).map(Number);
const w = x1 - x0;
const h = y1 - y0;
const out = new PNG({ width: w * scale, height: h * scale });
for (let y = 0; y < h * scale; y += 1) {
  for (let x = 0; x < w * scale; x += 1) {
    const sx = x0 + Math.floor(x / scale);
    const sy = y0 + Math.floor(y / scale);
    const si = (src.width * sy + sx) << 2;
    const di = (out.width * y + x) << 2;
    // Paint transparency as mid grey so an outline is visible against it.
    const a = src.data[si + 3] / 255;
    out.data[di] = Math.round(128 + (src.data[si] - 128) * a);
    out.data[di + 1] = Math.round(128 + (src.data[si + 1] - 128) * a);
    out.data[di + 2] = Math.round(128 + (src.data[si + 2] - 128) * a);
    out.data[di + 3] = 255;
  }
}
fs.writeFileSync('.qa/logo-crop.png', PNG.sync.write(out));
console.log('source', src.width, 'x', src.height, '-> crop', w, 'x', h, 'at', x0, y0, 'scale', scale);

// Report the ink bounding box of every column in the window, which is how the dot
// is separated from the stem under it.
const rows = [];
for (let y = 0; y < h; y += 1) {
  let first = -1;
  let last = -1;
  for (let x = 0; x < w; x += 1) {
    const si = (src.width * (y0 + y) + (x0 + x)) << 2;
    if (src.data[si + 3] > 40) {
      if (first < 0) first = x;
      last = x;
    }
  }
  if (first >= 0) rows.push(`${y0 + y}: ${x0 + first}..${x0 + last}`);
}
console.log(rows.join('\n'));
