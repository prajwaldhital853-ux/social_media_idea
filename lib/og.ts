import type { Metadata } from 'next';

/**
 * Share-preview metadata for the three routes people paste into WhatsApp,
 * Viber and Facebook. Crawlers arrive without a session, so every read is the
 * anonymous API response and every card falls back to the branded default.
 */

// Resolved the same way next.config.js resolves it, because a crawler reading a page and
// the rewrite proxying its calls must be pointed at the same database. VERCEL names the
// hosted API; every other deploy reads the row, whose default is the local dev box.
const API_ORIGIN = process.env.VERCEL
  ? 'https://api.exposing.online'
  : (process.env.EXPOSING_API_ORIGIN || 'http://127.0.0.1:8001');

// The API behind nginx answers a plain-HTTP call with a redirect to itself over https, and
// an unencrypted hop on an internal port has no certificate to land on. The header is what
// the container's own health check sends for the same reason: without it every read below
// quietly fails, and a real profile is described to Google as an account that does not exist.
const FORWARD = { 'X-Forwarded-Proto': 'https' };

/** One anonymous read of the API. A door that fails is answered with `null`, because a
 *  crawler is owed a page with the branded card rather than a server error. */
export async function anonRead(path: string): Promise<any> {
  try {
    const res = await fetch(`${API_ORIGIN}${path}`, { headers: FORWARD, signal: AbortSignal.timeout(4000), cache: 'no-store' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://social-media-idea.vercel.app').replace(/\/$/, '');

const DEFAULT_IMAGE = `${SITE_URL}/exposing-icon.png`;
const DESCRIPTION = 'Photos, clips and stories from your corner of the world, on Exposing.';

const clip = (value: string | undefined | null, max = 180): string => {
  const text = (value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function card(title: string, description: string, path: string, images: string[], type: 'article' | 'profile'): Metadata {
  const url = `${SITE_URL}${path}`;
  const picture = images.filter(Boolean).slice(0, 2);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type, title, description, url, siteName: 'Exposing',
      images: picture.length ? picture.map(src => ({ url: src })) : [{ url: DEFAULT_IMAGE }],
    },
    twitter: {
      card: picture.length ? 'summary_large_image' : 'summary',
      title, description, images: picture.length ? picture : [DEFAULT_IMAGE],
    },
  };
}

const abs = (src?: string | null): string => (!src ? '' : /^https?:/i.test(src) ? src : `${SITE_URL}${src}`);

const stills = (row: any): string[] =>
  (row.media || [])
    .filter((m: any) => m.kind !== 'video' && (m.url || m.file))
    .map((m: any) => abs(m.url || m.file));

/** A clip has no stored cover frame, so the next best face to put on a shared
 *  card is the author's own avatar rather than the site's generic banner. */
const face = (row: any): string => abs(row.author_avatar_url);

export async function postMetadata(id: string): Promise<Metadata> {
  const row = await anonRead(`/api/posts/${id}/`);
  const path = `/post/${id}`;
  if (!row) return card('Post on Exposing', DESCRIPTION, path, [], 'article');
  const who = clip(row.author_name || row.author_username, 60);
  const where = row.place ? ` at ${clip(row.place, 40)}` : '';
  const title = `${who}${where}, Exposing`;
  const pictures = stills(row);
  const video = (row.media || []).find((m: any) => m.kind === 'video');
  return card(
    clip(title, 90),
    clip(row.text) || (video ? 'Watch this clip on Exposing.' : 'See this photo on Exposing.'),
    path,
    pictures.length ? pictures : face(row) ? [face(row)] : [],
    'article',
  );
}

const slot = (index: number): number => (Number.isFinite(index) && index > 0 ? Math.trunc(index) : 0);

/** `/post/<id>/media/<n>`: the page the photo viewer's share button hands over, so
 *  the card carries the slide on screen rather than whatever the post starts with. */
export async function mediaMetadata(id: string, index: number): Promise<Metadata> {
  const row = await anonRead(`/api/posts/${id}/`);
  const n = slot(index);
  const path = `/post/${id}/media/${n}`;
  if (!row) return card('Photo on Exposing', DESCRIPTION, path, [], 'article');
  const who = clip(row.author_name || row.author_username, 60);
  const items = (row.media || []).filter((m: any) => m.url || m.file);
  const shown = items[n];
  const moving = !!shown && shown.kind === 'video';
  const still = moving ? '' : abs(shown?.url || shown?.file);
  const album = items.length > 1 ? ` (${n + 1}/${items.length})` : '';
  return card(
    clip(`${who}${album}, ${moving ? 'Clip' : 'Photo'} on Exposing`, 90),
    clip(row.text) || (still ? 'See this photo on Exposing.' : 'Watch this clip on Exposing.'),
    path,
    [still || stills(row)[0] || face(row)],
    'article',
  );
}

/** `/video/<postId>-<index>`: the reel's own card, so a clip pasted into
 *  WhatsApp shows its face rather than the site's default banner. */
export async function reelMetadata(key: string): Promise<Metadata> {
  const id = key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key;
  const row = await anonRead(`/api/posts/${id}/`);
  const path = `/video/${key}`;
  if (!row) return card('Reel on Exposing', DESCRIPTION, path, [], 'article');
  const who = clip(row.author_name || row.author_username, 50);
  const video = (row.media || []).find((m: any) => m.kind === 'video');
  const images = [abs(video?.thumbnail_url), ...stills(row), face(row)].filter(Boolean);
  return card(
    clip(`${who}, Reel on Exposing`, 90),
    clip(row.text) || 'Watch this clip on Exposing.',
    path,
    images,
    'article',
  );
}

export async function profileMetadata(username: string): Promise<Metadata> {
  const row = await anonRead(`/api/profiles/${username}/`);
  const path = `/u/${username}`;
  if (!row) return card('@' + username, 'This account does not exist.', path, [], 'profile');
  const name = clip(row.name || username, 60);
  return card(
    `${name} (@${row.username}), Exposing`,
    clip(row.bio) || `${Number(row.followers) || 0} followers on Exposing.`,
    path,
    [abs(row.cover_url), abs(row.avatar_url)],
    'profile',
  );
}

export async function listingMetadata(id: string): Promise<Metadata> {
  const row = await anonRead(`/api/marketplace/${id}/`);
  const path = `/marketplace/${id}`;
  if (!row) return card('Listing on Exposing', DESCRIPTION, path, [], 'article');
  const price = Number(row.price);
  const title = `${clip(row.title, 60)}${Number.isFinite(price) ? ` · NPR ${price.toLocaleString('en-US')}` : ''}, Exposing`;
  return card(
    clip(title, 95),
    clip(row.description) || `${row.category || 'For sale'}${row.location ? ` in ${row.location}` : ''}.`,
    path,
    (row.images || []).map((image: any) => abs(image.url)),
    'article',
  );
}
