import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

/**
 * The comment chime, shipped as the motif the site synthesises note by note:
 * a rising D5, A5, D6 with its quiet octave edge, rendered once into `assets/chime.wav`
 * so the phone plays the same three strokes the browser draws on its audio clock.
 *
 * One player is kept for the session the way the site keeps one AudioContext: a chime
 * that arrives while one is still ringing rewinds it, which is what the site's own
 * scheduling does with a second motif written over a running clock.
 */
let player: AudioPlayer | null = null;

export function playChime(): void {
  try {
    if (!player) player = createAudioPlayer(require('../assets/chime.wav'));
    void player.seekTo(0);
    player.play();
  } catch { /* a phone with no audio here is left quiet, as on the site */ }
}
