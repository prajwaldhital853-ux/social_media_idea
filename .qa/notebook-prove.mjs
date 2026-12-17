/**
 * Does a real fall still survive the trail of steps that led it?
 *
 * The notebook is twelve slots and `noteStep` writes into the same buffer as an error, which
 * is the flaw worth proving shut: a reader who walks a profile opens and closes enough
 * pictures to fill it, and the crash worth reading about would be the first thing thrown out.
 * The buffer's own code is cut out of the file so this tests what ships, not a copy of it.
 */
import fs from 'node:fs';

const all = fs.readFileSync('D:/social_medial/native/lib/ErrorGuard.tsx', 'utf8');
const body = all.slice(all.indexOf('const KEY ='), all.indexOf('/** The newest few problems'))
  .replace(/export interface ErrorNote \{[\s\S]*?\n\}\n/, '')
  .replace(/ErrorNote\['kind'\]|ErrorNote\[\]|ErrorNote/g, 'any')
  .replace(/\|\s*null/g, '')
  .replace(/Promise<any>/g, 'any')
  .replace(/:\s*(void|string|number|boolean|any|unknown)/g, '')
  .replace(/export /g, '');

const wrapper = `
const disk = { written: null };
const AsyncStorage = {
  setItem: (k, v) => { disk.written = v; return Promise.resolve(); },
  getItem: () => Promise.resolve(null),
  removeItem: () => Promise.resolve(),
};
${body}
return {
  step: (m) => noteStep(m),
  fall: (m) => record({ at: 1, message: m, route: 'r', stack: '', kind: 'async' }),
  peek: () => notes.map(n => n.message),
  slots: () => KEEP,
  written: () => disk.written,
};`;

const mk = () => new Function(wrapper)();
const mod = mk();

const fails = [];
const check = (label, got, want) => { if (got !== want) fails.push(`${label}: got ${got}, want ${want}`); };

// Twenty opens and closes, then one real fall: the fall is in, and the newest steps are too.
for (let i = 0; i < 20; i++) mod.step(`zoom open ${i}`);
check('steps alone fill the buffer', mod.peek().length, mod.slots());
mod.fall('the bad thing');
const after = mod.peek();
check('the fall is kept', after.includes('the bad thing'), true);
check('only four steps are kept for a fall', after.filter(m => m.startsWith('step:')).length, 4);
check('the notebook shrank to make room', after.length, 5);
check('the newest steps survived', after.includes('step: zoom open 19'), true);
check('the oldest steps went', after.includes('step: zoom open 0'), false);
check('the fall is the newest line', after[after.length - 1], 'the bad thing');
check('the write reached the disk', JSON.parse(mod.written()).length, 5);

// A second fall keeps the first: the trimming only ever throws away steps.
mod.fall('another one');
check('an earlier fall outranks the trail', mod.peek().filter(m => !m.startsWith('step:')).length, 2);

// A notebook of nothing but steps still has room for twelve of them.
const fresh = mk();
for (let i = 0; i < 6; i++) fresh.step(`s${i}`);
check('steps are not trimmed against each other', fresh.peek().length, 6);

if (fails.length) {
  console.log('FAIL');
  for (const f of fails) console.log('  ' + f);
  process.exit(1);
}
console.log('notebook: 10 checks, all as intended');
