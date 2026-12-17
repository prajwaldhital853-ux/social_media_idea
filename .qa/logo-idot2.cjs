const fs = require('fs');
const { PNG } = require('../native/node_modules/pngjs');
const p = PNG.sync.read(fs.readFileSync('native/assets/logo-dark.png'));
const { width: W, height: H, data } = p;
const alpha = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : data[(y * W + x) * 4 + 3]);
function runs(line, fixed, axis) {
  const out = [];
  let on = false, from = 0;
  for (let i = 0; i < (axis === 'x' ? W : H); i++) {
    const a = axis === 'x' ? alpha(i, fixed) : alpha(fixed, i);
    if (a > 40 && !on) { on = true; from = i; }
    else if (a <= 40 && on) { on = false; out.push([from, i - 1]); }
  }
  if (on) out.push([from, axis === 'x' ? W - 1 : H - 1]);
  return out;
}
console.log('image', W, H);
for (const y of [278, 285, 290, 295, 300, 305, 310, 315, 320, 322]) console.log('row', y, JSON.stringify(runs(null, y, 'x')));
for (const x of [845, 855, 867, 880, 890]) console.log('col', x, JSON.stringify(runs(x, null, 'y')));
