/**
 * The comment chime, written by the browser instead of shipped as a file.
 *
 * A sound file has to be downloaded before the first one is ever heard, and a page
 * opened in a background tab is not allowed to play anything until a hand touches it.
 * Three short sine notes cost neither: no request, no asset to cache, no autoplay
 * protest beyond the one gesture the visitor has already made to get here.
 *
 * The shape of it is chosen to be listened to often. A rising D5, A5, D6 is the open
 * fifth and its octave, which reads as friendly rather than as an alarm; each note
 * arrives over twelve milliseconds so there is no click at the front, fades on a curve
 * rather than a cut, and the whole thing sits under a low-pass so the top of the
 * octave cannot turn sharp. The peaks stay near a tenth of the way to full volume.
 */

interface AudioCtor {
  new (): AudioContext;
}

const NOTES: [number, number][] = [
  [587.33, 0.075],
  [880.00, 0.060],
  [1174.66, 0.042],
];

/** How far apart the notes start, and how long each one is left to fade. */
const SPACING = 0.095;
const DECAY = 0.62;

let ctx: AudioContext | null = null;

/**
 * The browser will not let a page make a sound until it has been interacted with, and
 * the AudioContext is born asleep until that touch happens. So the context is built and
 * woken inside the gesture itself, which is the only moment the browser is obliged to
 * honour it. The listener stays attached because a gesture after the motif is written is
 * worth nothing: the browser has already let go of that sound.
 *
 * Safari is the reason `strike` is here. iOS in particular asks that something actually
 * be played through the context inside the gesture before it treats the audio hardware as
 * switched on, and a `resume()` alone has left it asleep. One frame of nothing costs no
 * listener and no download, and it is what makes the first real chime of a session arrive
 * rather than be silently dropped.
 */
function strike(audio: AudioContext) {
  const blank = audio.createBuffer(1, 1, audio.sampleRate || 44100);
  const src = audio.createBufferSource();
  src.buffer = blank;
  src.connect(audio.destination);
  src.start(0);
}

function wake() {
  try {
    const Ctor: AudioCtor | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return;
    if (!ctx) ctx = new Ctor();
    if (ctx.state !== 'running') void ctx.resume().catch(() => { /* refused: the next touch is asked again */ });
    try { strike(ctx); } catch { /* a browser that refuses a silent frame will refuse a loud one */ }
  } catch { /* no audio here, and no complaint about it either */ }
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', wake, { passive: true });
  window.addEventListener('pointerup', wake, { passive: true });
  window.addEventListener('keydown', wake);
  window.addEventListener('touchstart', wake, { passive: true });
  window.addEventListener('touchend', wake, { passive: true });
}

/** One struck note: the fundamental, and its octave a fifth as loud for the bell edge. */
function voice(audio: AudioContext, out: AudioNode, freq: number, peak: number, start: number) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + DECAY);
  osc.connect(gain);
  gain.connect(out);
  osc.start(start);
  osc.stop(start + DECAY + 0.05);

  const edge = audio.createOscillator();
  const edgeGain = audio.createGain();
  edge.type = 'sine';
  edge.frequency.value = freq * 2;
  edgeGain.gain.setValueAtTime(0.0001, start);
  edgeGain.gain.exponentialRampToValueAtTime(peak * 0.2, start + 0.01);
  edgeGain.gain.exponentialRampToValueAtTime(0.0001, start + DECAY * 0.5);
  edge.connect(edgeGain);
  edgeGain.connect(out);
  edge.start(start);
  edge.stop(start + DECAY * 0.5 + 0.05);
}

/**
 * The motif, wired and struck.
 *
 * Every note is placed against the audio clock, which only moves while the context is
 * running. Scheduling from a paused clock is the quiet desktop bug: the resume takes a
 * few hundred milliseconds, the clock jumps to now, and notes written for "two frames
 * ago" all land in the past at once, which the browser plays as nothing.
 */
function playMotif() {
  const audio = ctx;
  if (!audio) return;
  const soft = audio.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 4200;
  soft.Q.value = 0.6;
  const master = audio.createGain();
  master.gain.value = 1;
  soft.connect(master);
  master.connect(audio.destination);
  const start = audio.currentTime + 0.02;
  NOTES.forEach(([freq, peak], i) => voice(audio, soft, freq, peak, start + i * SPACING));
  // A finished motif has nothing left to say, and one node left wired up forever is
  // how a page that chimes all day ends up holding the whole session together.
  window.setTimeout(() => { try { master.disconnect(); } catch { /* already gone */ } }, (DECAY + SPACING * NOTES.length + 0.3) * 1000);
}

export function playChime() {
  if (typeof window === 'undefined') return;
  const Ctor: AudioCtor | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return;
  try {
    if (!ctx) ctx = new Ctor();
  } catch { /* a browser with no audio at all is simply left quiet */ }
  if (!ctx) return;
  const audio = ctx;
  if (audio.state === 'running') {
    playMotif();
    return;
  }
  // Waking takes a few hundred milliseconds, so the notes are written after it lands and
  // not before. A page nobody has ever touched stays refused, and the deadline is there so
  // a sound asked for at one moment cannot arrive late enough to be confusing.
  let settled = false;
  const go = () => {
    if (settled) return;
    if (audio.state !== 'running') return;
    settled = true;
    audio.removeEventListener('statechange', go);
    playMotif();
  };
  audio.addEventListener('statechange', go);
  void audio.resume().then(go).catch(() => { /* the visitor has not touched this page yet */ });
  window.setTimeout(() => {
    if (settled) return;
    settled = true;
    audio.removeEventListener('statechange', go);
  }, 1200);
}
