import type { VideoPlayer } from 'expo-video';

/**
 * One clip is *heard* at a time on the phone, whichever screen it sits on. A stack keeps
 * the screen it pushed past mounted and a list keeps the cells the reader scrolled off, so
 * a player nobody is looking at is only ever stopped by the hand that starts another. That
 * is what reads as the previous reel talking under the current one. Quiet clips are left
 * running: several cards playing side by side is how the feed is drawn.
 */
const voices = new Set<VideoPlayer>();

/**
 * A clip the phone has already taken back answers nothing.
 *
 * Every call below reaches a native decoder, and expo-video releases a player the moment
 * its view goes away — which can happen before this registry is told. Asking a dead player
 * to pause throws out of a cleanup or an unmount, and a throw nobody is standing over is
 * what used to end the app.
 */
function quiet(player: VideoPlayer): void {
  try {
    player.pause();
  } catch { /* the decoder is already gone */ }
}

export function claimVoice(player: VideoPlayer): void {
  voices.add(player);
}

export function releaseVoice(player: VideoPlayer): void {
  voices.delete(player);
  quiet(player);
}

/** Whether the phone still holds this decoder. A released player answers nothing. */
function audible(player: VideoPlayer): boolean {
  try {
    return !player.muted;
  } catch {
    return false;
  }
}

export function hushExcept(player: VideoPlayer): void {
  voices.forEach(other => { if (other !== player && audible(other)) quiet(other); });
}

/**
 * Stop everything the app has ever put on the air, and leave the registry standing so
 * the clips that survive still answer to a hush. A seat change is the one moment where
 * no clip has a right to keep running: the screens a stack left behind stay mounted
 * under `freezeOnBlur`, so their players are still holding decoders and still speaking
 * while the new seat's own rows mount on top of them. That is the echo, and the decoders
 * it keeps allocated is the lag that ends in a crash.
 */
export function quietAll(): void {
  voices.forEach(other => { quiet(other); });
}
