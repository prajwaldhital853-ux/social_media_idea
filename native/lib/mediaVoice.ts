import type { VideoPlayer } from 'expo-video';

/**
 * One clip is *heard* at a time on the phone, whichever screen it sits on. A stack keeps
 * the screen it pushed past mounted and a list keeps the cells the reader scrolled off, so
 * a player nobody is looking at is only ever stopped by the hand that starts another. That
 * is what reads as the previous reel talking under the current one. Quiet clips are left
 * running: several cards playing side by side is how the feed is drawn.
 */
const voices = new Set<VideoPlayer>();

export function claimVoice(player: VideoPlayer): void {
  voices.add(player);
}

export function releaseVoice(player: VideoPlayer): void {
  voices.delete(player);
  player.pause();
}

export function hushExcept(player: VideoPlayer): void {
  voices.forEach(other => { if (other !== player && !other.muted) other.pause(); });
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
  voices.forEach(other => { other.pause(); });
}
