const fs = require('fs');

const { PNG } = require('../native/node_modules/pngjs');
const p = PNG.sync.read(fs.readFileSync('native/assets/logo-dark.png'));
const { width: W, data } = p;
const px = (x, y) => { const i = (y * W + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; };
for (const y of [285, 292, 298, 305, 312]) {
  const line = [];
  for (let x = 840; x <= 896; x += 2) line.push(`${x}:${px(x, y).join(',')}`);
  console.log('y', y, line.join(' '));
}
