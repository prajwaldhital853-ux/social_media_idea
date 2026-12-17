/**
 * Does the stage ask actually quiet the shelf, and does it let go again?
 *
 * `holdStage` is a module counter with a forEach over a Set of native players behind it, and
 * the two things that would hurt are (a) a card that stays silent after the picture closes
 * because the counter never came back down, and (b) one dead player ending the sweep for the
 * rest. Both are answerable with a stub in place of expo-video, off the phone.
 */
import fs from 'node:fs';

const src = fs.readFileSync('D:/social_medial/native/lib/mediaVoice.ts', 'utf8')
  .replace(/^import type .*$/m, '')
  .replace(/<VideoPlayer>/g, '')
  .replace(/: VideoPlayer/g, '')
  .replace(/: void/g, '')
  .replace(/: boolean/g, '')
  .replace(/export /g, '');

const mod = new Function(`${src}\nreturn { claimVoice, releaseVoice, hushExcept, quietAll, holdStage, stageHeld, quiet, speak };`)();

const log = [];
function stub({ name, dead = false, muted = false }) {
  return {
    name,
    get muted() {
      if (dead) throw new TypeError('player is released');
      return muted;
    },
    pause() {
      if (dead) throw new TypeError('player is released');
      log.push(`pause:${name}`);
      muted = true;
    },
    play() {
      if (dead) throw new TypeError('player is released');
      log.push(`play:${name}`);
      muted = false;
    },
  };
}

const fails = [];
const check = (label, got, want) => {
  if (got !== want) fails.push(`${label}: got ${got}, want ${want}`);
};

const a = stub({ name: 'a' });
const b = stub({ name: 'b' });
const gone = stub({ name: 'gone', dead: true });
mod.claimVoice(a);
mod.claimVoice(b);
mod.claimVoice(gone);

// Opening the picture puts every clip on the shelf down, and a dead player does not stop
// the sweep for the ones that are still alive.
log.length = 0;
mod.holdStage(true);
check('held after open', mod.stageHeld(), true);
check('dead player skipped', log.includes('pause:gone'), false);
check('a went quiet', a.muted, true);
check('b went quiet', b.muted, true);

// Two pictures stacked, then both closed: the count has to land on zero, not on one, or the
// feed under them never gets its voice back.
mod.holdStage(true);
log.length = 0;
mod.holdStage(false);
check('still held with one open', mod.stageHeld(), true);
mod.holdStage(false);
check('released when the last closed', mod.stageHeld(), false);
check('one more close cannot go negative', (mod.holdStage(false), mod.stageHeld()), false);

// A clip the reader starts after the picture is gone plays, and hushing the shelf leaves
// the one that asked alone.
a.play();
b.play();
log.length = 0;
mod.hushExcept(a);
check('hush left the asked one alone', log.join(','), 'pause:b');
check('the asked one kept its voice', a.muted, false);
log.length = 0;
mod.speak(a);
mod.quiet(b);
check('the pair reaches the live players', log.join(','), 'play:a,pause:b');
check('a dead ask is swallowed', (mod.speak(gone), mod.quiet(gone), true), true);

mod.releaseVoice(a);
mod.releaseVoice(b);
mod.releaseVoice(gone);

if (fails.length) {
  console.log('FAIL');
  for (const f of fails) console.log('  ' + f);
  process.exit(1);
}
console.log('stage hold: 11 checks, all as intended');
