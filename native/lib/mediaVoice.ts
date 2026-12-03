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
