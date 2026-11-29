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
 * No browser lets a page make a sound before it has been interacted with, and the one
 * that decides is the click that opened the site. Until that happens the chime is
 * simply not tried, so a tab loaded behind another never queues up a noise.
 */
let touched = false;
if (typeof window !== 'undefined') {
  const allow = () => { touched = true; };
  window.addEventListener('pointerdown', allow, { once: true, passive: true });
  window.addEventListener('keydown', allow, { once: true });
  window.addEventListener('touchstart', allow, { once: true, passive: true });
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

export function playChime() {
  if (typeof window === 'undefined' || !touched) return;
  const Ctor: AudioCtor | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return;
  try {
    if (!ctx) ctx = new Ctor();
    const audio = ctx;
    if (audio.state === 'suspended') void audio.resume();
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
  } catch { /* a browser that will not let a page speak is left to stay quiet */ }
}
