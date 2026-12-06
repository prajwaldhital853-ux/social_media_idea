import { ImageManipulator, SaveFormat, type ImageResult } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { ApiError, api } from './api';

/**
 * The two steps every media write on the site takes, in the app: the file is
 * resized on the device first (nothing heavier than the site's own edge leaves
 * the phone), then handed to `POST /api/uploads/` as multipart, and the url that
 * comes back is what a JSON body carries. There is no multipart profile door.
 */

/** The edges `profileImage(file, max)` passes on the site. */
export const AVATAR_EDGE = 320;
export const COVER_EDGE = 1600;
/** `resizeImage(file)` inside `imageFromFile`, which is what a post photo runs through. */
export const POST_EDGE = 2560;

/** The tile the chooser allows before the composer's own limits are read. */
export const MAX_CLIP = 3;

/** `MAX_PHOTO_MB`, which is what a profile picture is weighed against. */
export const MAX_STILL_MB = 10;

export interface Attachment {
  uri: string;
  url: string;
  kind: 'image' | 'video';
  width: number;
  height: number;
  /** Seconds, rounded the way the site's payload carries it. */
  duration: number;
}

/** The words the site prints when a chosen file cannot be used. */
export const PICK_LINES = {
  notImage: 'Choose a JPEG, PNG or WebP image.',
  notPhotoOrVideo: 'Choose a JPEG, PNG or WebP photo, or a video.',
  empty: 'That file is empty, choose another one.',
  notVideo: 'Reels need a video, choose a video file.',
  unreadable: 'This file could not be opened. Try another one.',
  badVideo: 'This video could not be read. Try another clip.',
  preparing: 'Preparing your attachment…',
  refused: 'Your post could not be published.',
};

const mb = (bytes: number): string => {
  const out = (bytes / 1048576).toFixed(1);
  return out.endsWith('.0') ? out.slice(0, -2) : out;
};

const tooBig = (label: string, maxMb: number, bytes: number): string =>
  `${label} must be under ${maxMb} MB, this one is ${mb(bytes)} MB.`;

/** The message a refusal deserves: the server's own sentence when it sent one. */
export const refusalOf = (err: unknown): string => {
  if (err instanceof ApiError && err.detail) return err.detail;
  return PICK_LINES.unreadable;
};

/** A picture's longer edge pulled down to `max`, and nothing when it already fits. */
const fit = (width: number, height: number, max: number) => {
  const long = Math.max(width, height);
  if (!long || long <= max) return null;
  const scale = max / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

interface Chosen {
  uri: string;
  width: number;
  height: number;
  mimeType?: string;
  fileName?: string | null;
  fileSize?: number;
  duration?: number | null;
  type?: 'image' | 'video' | 'livePhoto' | 'pairedVideo' | null;
}

const isClip = (asset: Chosen): boolean =>
  asset.type === 'video' || /^video\//.test(asset.mimeType || '');

/** A clip, checked and uploaded whole: a phone has no way to re-encode it here. */
async function uploadClip(
  asset: Chosen,
  videoMb: number,
  videoSeconds: number,
  onProgress?: (pct: number) => void,
): Promise<Attachment> {
  const seconds = Math.round((asset.duration || 0) / 1000);
  if (asset.fileSize && asset.fileSize > videoMb * 1048576) {
    throw new Error(tooBig('Video', videoMb, asset.fileSize));
  }
  // Zero means no ceiling was asked for, which is how the site's chooser runs: it
  // reads the clip's length and lets the composer's own limits answer for it.
  if (videoSeconds > 0 && seconds > videoSeconds) {
    throw new Error(`Choose a video up to ${videoSeconds} seconds long, this one runs ${seconds}.`);
  }
  const ext = (asset.fileName || '').match(/\.(mp4|webm|mov)$/i)?.[1]?.toLowerCase() || 'mp4';
  const up = await api.upload(
    {
      uri: asset.uri,
      name: asset.fileName || `clip.${ext}`,
      type: asset.mimeType || `video/${ext === 'mov' ? 'quicktime' : ext}`,
    },
    (pct) => onProgress?.(Math.min(99, pct)),
  );
  return {
    uri: asset.uri,
    url: up.url,
    kind: 'video',
    width: Math.round(asset.width || 0),
    height: Math.round(asset.height || 0),
    duration: seconds,
  };
}

/** A picture the library handed over, before any framing. */
export interface Still {
  uri: string;
  width: number;
  height: number;
}

/** The file box the site's own input opens: one picture, checked the site's way. */
export async function chooseStill(maxMb = MAX_STILL_MB): Promise<Still | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    quality: 1,
  });
  if (result.canceled) return null;
  const asset = (result.assets || [])[0] as Chosen | undefined;
  if (!asset || !asset.uri) throw new Error(PICK_LINES.empty);
  if (asset.mimeType && !/image\/(jpeg|png|webp)/.test(asset.mimeType)) throw new Error(PICK_LINES.notImage);
  if (asset.fileSize && asset.fileSize > maxMb * 1048576) throw new Error(tooBig('Photo', maxMb, asset.fileSize));
  return { uri: asset.uri, width: Math.round(asset.width || 0), height: Math.round(asset.height || 0) };
}

/** The framing step a screen with a crop sheet runs the picked picture through. */
export type FrameStep = (still: Still) => Promise<Still | null>;

/**
 * The picture pulled down to `edge` and written back out as a JPEG.
 *
 * The ceiling goes on the *load* and not only on the shrink. The old call decoded the
 * whole camera file into a bitmap and cut that down, so a 108-megapixel photo asked the
 * app for a few hundred megabytes of native heap in the one moment the feed is already
 * holding a clip decoder — and a phone does not throw a JavaScript error for that, it
 * ends the process. Decoding capped means the full picture is never in memory, and the
 * `resize` afterwards still lands the exact edge the payload reports.
 */
async function shrink(uri: string, width: number, height: number, edge: number): Promise<ImageResult> {
  const target = fit(width || edge, height || edge, edge);
  const context = ImageManipulator.manipulate(uri, { maxWidth: edge, maxHeight: edge });
  if (target) context.resize(target);
  const made = await context.renderAsync();
  try {
    return await made.saveAsync({ compress: 0.86, format: SaveFormat.JPEG });
  } finally {
    // The decoded bitmap is the memory the phone cannot afford to keep, and waiting for the
    // garbage collector to notice it is what made a second pick in a row fail.
    made.release();
    context.release();
  }
}

/** What `profileImage(file, max)` leaves on the site: the edge, then the upload. */
export async function uploadStill(
  still: Still,
  edge: number,
  name: string,
  onProgress?: (pct: number) => void,
): Promise<{ uri: string; url: string }> {
  const sized = await shrink(still.uri, still.width, still.height, edge);
  const up = await api.upload(
    { uri: sized.uri, name: `${name}.jpg`, type: 'image/jpeg' },
    (pct) => onProgress?.(Math.min(99, pct)),
  );
  return { uri: sized.uri, url: up.url };
}

/** A picture chosen from the library, framed, resized and uploaded. Returns null when
 * the reader closes the picker or the crop sheet without choosing. */
export async function pickPicture(
  edge: number,
  name: string,
  maxMb = MAX_STILL_MB,
  onProgress?: (pct: number) => void,
  frame?: FrameStep,
): Promise<{ uri: string; url: string } | null> {
  const chosen = await chooseStill(maxMb);
  if (!chosen) return null;
  const framed = frame ? await frame(chosen) : chosen;
  if (!framed) return null;
  return uploadStill(framed, edge, name, onProgress);
}

/** The doors `mediaFromFile` is asked to open, in the composer's own words. */
export interface AttachAsk {
  /** The file box the site's `accept` attribute would have carried. */
  allow: 'both' | 'images' | 'videos';
  photoCount: number;
  videoCount: number;
  photoMb: number;
  videoMb: number;
  videoSeconds: number;
  /** What the composer already holds, so a cap is read before bytes are uploaded. */
  heldImages: number;
  heldVideos: number;
}

/** One photo or clip for a post: the site's composer takes them a few at a time. */
export async function pickAttachments(
  ask: AttachAsk,
  onProgress?: (name: string, pct: number) => void,
): Promise<Attachment[]> {
  const types: ('images' | 'videos')[] = ask.allow === 'both'
    ? ['images', 'videos']
    : ask.allow === 'videos' ? ['videos'] : ['images'];
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: types,
    allowsMultipleSelection: ask.photoCount > 1,
    quality: 1,
  });
  if (result.canceled) return [];
  const assets = (result.assets || []) as Chosen[];
  const out: Attachment[] = [];
  let images = ask.heldImages;
  let videos = ask.heldVideos;
  for (const asset of assets) {
    if (!asset || !asset.uri) throw new Error(PICK_LINES.empty);
    if (isClip(asset)) {
      if (videos >= ask.videoCount) throw new Error(`Up to ${ask.videoCount} videos per post, remove a clip first.`);
      const name = asset.fileName || 'clip.mp4';
      const clip = await uploadClip(asset, ask.videoMb, ask.videoSeconds, (pct) => onProgress?.(name, pct));
      out.push(clip);
      videos += 1;
      continue;
    }
    if (asset.mimeType && !/image\/(jpeg|png|webp)/.test(asset.mimeType)) throw new Error(PICK_LINES.notPhotoOrVideo);
    if (images >= ask.photoCount) throw new Error(`You can attach up to ${ask.photoCount} photos.`);
    const name = asset.fileName || 'photo.jpg';
    if (asset.fileSize && asset.fileSize > ask.photoMb * 1048576) throw new Error(tooBig('Photo', ask.photoMb, asset.fileSize));
    const sized = await shrink(asset.uri, asset.width, asset.height, POST_EDGE);
    const up = await api.upload(
      { uri: sized.uri, name, type: 'image/jpeg' },
      (pct) => onProgress?.(name, Math.min(99, pct)),
    );
    out.push({
      uri: sized.uri,
      url: up.url,
      kind: 'image',
      width: sized.width || Math.round(asset.width || 0),
      height: sized.height || Math.round(asset.height || 0),
      duration: 0,
    });
    images += 1;
  }
  return out;
}

/** The chooser's reel door: clips only, with the bar the site runs while they go up. */
export async function pickClips(
  videoMb: number,
  videoSeconds: number,
  onProgress?: (pct: number) => void,
): Promise<Attachment[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: true,
    quality: 1,
  });
  if (result.canceled) return [];
  const assets = (result.assets || []) as Chosen[];
  if (!assets.length) throw new Error(PICK_LINES.notVideo);
  if (assets.length > MAX_CLIP) throw new Error(`Up to ${MAX_CLIP} videos per reel, pick fewer clips.`);
  const out: Attachment[] = [];
  for (const asset of assets) {
    if (!asset || !asset.uri) throw new Error(PICK_LINES.empty);
    if (!isClip(asset)) throw new Error(PICK_LINES.notVideo);
    out.push(await uploadClip(asset, videoMb, videoSeconds, onProgress));
  }
  return out;
}
