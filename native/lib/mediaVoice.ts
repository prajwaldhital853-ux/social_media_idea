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
export function quiet(player: VideoPlayer): void {
  try {
    player.pause();
  } catch { /* the decoder is already gone */ }
}

/** The same ask the other way: a clip the phone took back mid-call is not a fault. */
export function speak(player: VideoPlayer): void {
  try {
    player.play();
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

/**
 * How many full pictures are standing between the reader and the shelf behind them.
 *
 * A `Modal` is not a navigation: the screen it covers stays mounted, stays focused and
 * stays on the glass as far as its clips know, so every card behind a zoomed picture keeps
 * a decoder and keeps asking for the voice back. That is the worst moment for the phone's
 * memory — the picture itself is the biggest bitmap in the process.
 */
let stage = 0;

/** Put a full picture on the glass, and send the clips behind it quiet until it goes. */
export function holdStage(on: boolean): void {
  stage = Math.max(0, stage + (on ? 1 : -1));
  if (on) quietAll();
}

/** Whether a full picture is up: nothing behind it should measure, play or be re-asked. */
export function stageHeld(): boolean {
  return stage > 0;
}
