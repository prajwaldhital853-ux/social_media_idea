import { Media } from './types';
import { resizeImage, videoDuration } from './utils';
import { uploadDataUrl, uploadFile, Progress } from './upload';

export const MAX_VIDEO_MB = 150;
export const MAX_PHOTO_MB = 10;
/** A bank receipt is pages of text, so it is held to far less than a photo album. */
export const MAX_PDF_MB = 2;

const mb = (bytes: number) => Math.max(1, Math.round(bytes / (1024 * 1024)));

/** What a photo must already be before a picker spends time reading it. */
export function checkPhoto(file: File): void {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image.');
  }
  if (!file.size) throw new Error('That file is empty — choose another one.');
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) {
    throw new Error(`Photo must be under ${MAX_PHOTO_MB} MB — this one is ${mb(file.size)} MB.`);
  }
}

/** One photo, downscaled and uploaded to the API. */
export async function imageFromFile(file: File, onProgress?: Progress): Promise<Media> {
  const dataUrl = await resizeImageSafe(file);
  return { type: 'image', src: await uploadDataUrl(dataUrl, file.name || 'photo.jpg', onProgress) };
}

/**
 * Profile pictures and covers, downscaled to the frame that shows them. The bytes
 * go to /api/uploads/ and only the returned URL is kept: the database validates
 * these columns as URLs, so a data URL would be refused at write time.
 */
export async function profileImage(file: File, max: number, onProgress?: Progress): Promise<string> {
  checkPhoto(file);
  const dataUrl = await resizeImageSafe(file, max);
  return uploadDataUrl(dataUrl, file.name || 'photo.jpg', onProgress);
}

async function resizeImageSafe(file: File, max = 2048): Promise<string> {
  try {
    return await resizeImage(file, max);
  } catch {
    throw new Error('This photo could not be read. Try another one.');
  }
}

/**
 * A payment receipt the desk has to read. The bytes go to /api/uploads/ and only the
 * URL is kept, same as a photo, but nothing is re-encoded on the way: a bank's own
 * PDF is the evidence, and a picture of it is a weaker claim than the file itself.
 */
export async function pdfFromFile(file: File, onProgress?: Progress): Promise<string> {
  if (file.type !== 'application/pdf') {
    throw new Error('Choose the payment receipt as a PDF file.');
  }
  if (!file.size) throw new Error('That file is empty, choose another one.');
  if (file.size > MAX_PDF_MB * 1024 * 1024) {
    throw new Error(`Payment PDF must be under ${MAX_PDF_MB} MB, this one is ${mb(file.size)} MB.`);
  }
  return (await uploadFile(file, file.name, onProgress)).url;
}

export async function mediaFromFile(file: File, onProgress?: Progress): Promise<Media> {
  const video = file.type.startsWith('video/');
  if (!video && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP photo, or a video.');
  }
  if (!file.size) throw new Error('That file is empty — choose another one.');
  if (video && file.size > MAX_VIDEO_MB * 1024 * 1024) {
    throw new Error(`Video must be under ${MAX_VIDEO_MB} MB — this one is ${mb(file.size)} MB.`);
  }
  if (!video && file.size > MAX_PHOTO_MB * 1024 * 1024) {
    throw new Error(`Photo must be under ${MAX_PHOTO_MB} MB — this one is ${mb(file.size)} MB.`);
  }
  if (!video) return imageFromFile(file, onProgress);
  const src = URL.createObjectURL(file);
  let dur = 0;
  try {
    const seconds = await videoDuration(src);
    dur = Number.isFinite(seconds) ? seconds : 0;
  } catch {
    throw new Error('This video could not be read. Try another clip.');
  } finally {
    URL.revokeObjectURL(src);
  }
  return { type: 'video', src: (await uploadFile(file, undefined, onProgress)).url, dur };
}