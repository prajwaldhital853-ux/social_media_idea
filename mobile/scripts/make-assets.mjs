// Composes the brand art @capacitor/assets expects from the PNGs the site ships:
// a dark 2732x2732 splash with the white wordmark, and the eye tile on the same
// dark ground for the launcher icons. Run from mobile/: `node scripts/make-assets.mjs`.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pub = path.join(mobile, '..', 'public');
const out = path.join(mobile, 'assets');
mkdirSync(out, { recursive: true });

const BG = { r: 16, g: 17, b: 20, alpha: 1 }; // #101114

const logoW = 1240;
const logoH = Math.round((544 / 1200) * logoW);
const logo = await sharp(path.join(pub, 'exposing-logo-dark.png')).resize(logoW).toBuffer();

await sharp({ create: { width: 2732, height: 2732, channels: 4, background: BG } })
  .composite([{ input: logo, left: Math.round((2732 - logoW) / 2), top: Math.round((2732 - logoH) / 2) }])
  .flatten({ background: BG })
  .png()
  .toFile(path.join(out, 'splash.png'));

async function tile(file, px) {
  const mark = await sharp(path.join(pub, 'exposing-icon.png')).resize(px, px).toBuffer();
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BG } })
    .composite([{ input: mark, left: Math.round((1024 - px) / 2), top: Math.round((1024 - px) / 2) }])
    .flatten({ background: BG })
    .png()
    .toFile(path.join(out, file));
}

await tile('icon-only.png', 800);
await tile('icon-foreground.png', 560);
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: BG } })
  .png()
  .toFile(path.join(out, 'icon-background.png'));

console.log('brand art written to', out);
