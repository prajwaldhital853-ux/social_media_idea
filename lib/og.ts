import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { cache } from 'react';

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

/** One anonymous read, kept apart into its two kinds of failure, which is the whole
 *  difference between a correct page and a lie.
 *
 *  A door that answers 404 has looked at the row and says it is not there. A door that answers
 *  nothing is the other case: a restart, a timeout or a bad minute on the database.
 *
 *  `cache` makes the page body and `generateMetadata` share the one read instead of asking the
 *  API twice for the same address. */
const readOnce = cache(async (path: string): Promise<{ row: any; gone: boolean }> => {
  try {
    const res = await fetch(`${API_ORIGIN}${path}`, { headers: FORWARD, signal: AbortSignal.timeout(4000), cache: 'no-store' });
    return { row: res.ok ? await res.json() : null, gone: res.status === 404 };
  } catch {
    return { row: null, gone: false };
  }
});

/** Tell the crawler the row is gone, in the one way it is obliged to believe: a 404.
 *
 *  Until now an absent id answered 200 with a canonical pointing at itself, so
 *  `/marketplace/999999`, `/marketplace/anything` and every other id Google invents by walking
 *  the numbering became a unique, real-looking, empty page. That is a soft 404, and a site full
 *  of them is a site a search engine stops trusting, which is what "indexing request rejected"
 *  means.
 *
 *  It is called from the page component rather than from `generateMetadata`, and that is not a
 *  style choice: measured on this version of Next, a 404 raised while building metadata is
 *  swallowed and the page still ships as a 200. Only the body is honoured. A read that merely
 *  failed is deliberately left alone, because otherwise one bad minute against the database
 *  would drop every real post on the site out of Google's index, and pages that leave the index
 *  come back slowly. */
export async function requireRow(path: string): Promise<void> {
  const { gone } = await readOnce(path);
  if (canDeclareGone(gone)) notFound();
}

/** Whether the reader arriving at this page already holds a seat. */
function readerSignedIn(): boolean {
  try {
    return !!cookies().get('exposing_access')?.value;
  } catch {
    return false;
  }
}

/** Whether a 404 from the anonymous probe is allowed to end the page.
 *
 *  A seat sees more than this probe does, and every one of these doors answers 404 for both
 *  answers at once: the row is gone, and the row is held back. So a signed-in reader is refused
 *  the 404 and gets the screen instead, which asks for the row with their own seat and says "isn't
 *  available" when the seat genuinely is not enough. That is what a private account's own author
 *  needs: their post is live, and the cookie-less read that built this page cannot see it.
 *
 *  A crawler keeps the 404. It arrives with no seat, is refused at /api/, and is the reader the
 *  hard 404 exists for. */
function canDeclareGone(rowGone: boolean): boolean {
  return rowGone && !readerSignedIn();
}

/**
 * The row this address was built for, handed to the body as well as to the card.
 *
 * The 404 check above already paid for this read, and `cache` keeps it one question, so the
 * page gets its content for nothing. It matters because robots.txt rules `/api/` out: a
 * crawler is refused at every door the browser uses to build a screen, so without this the
 * HTML it judges is an empty frame, and an empty frame is a soft 404 no matter what the
 * metadata says.
 *
 * A signed-in reader is handed nothing on purpose. The anonymous row knows nothing about their
 * seat, so painting it would show a heart they had already pressed as empty, and their own
 * read answers in a beat anyway.
 */
export async function seedRow(path: string): Promise<any> {
  const { row, gone } = await readOnce(path);
  if (canDeclareGone(gone)) notFound();
  return row && !readerSignedIn() ? row : null;
}

/** How long one shelf answer is held, and how many rows travel in the HTML.
 *
 *  The hold exists because this runs on the busiest doors in the site: a burst of HTML
 *  requests should cost one read, not one each. Twenty seconds is shorter than a crawl and
 *  longer than any queue a shelf keeps, so the rows a page paints are the rows on the shelf. */
const SHELF_TTL = 20_000;
const SHELF_ROWS = 12;
const shelfHeld = new Map<string, { rows: any[]; at: number }>();

/**
 * The first page of a shelf, read where the rows are so the HTML carries them.
 *
 * A signed-in reader is deliberately skipped. Their own list answers in a beat, and painting
 * the public rows underneath a member's feed first would read as a flicker on the most-used
 * screen on the site; a crawler never gets an answer at all, and it is the crawler this exists
 * for. The rows are the same anonymous page the browser would have read, so a guest sees
 * exactly what they would have seen one frame later.
 */
export async function shelfRows(path: string): Promise<any[]> {
  if (readerSignedIn()) return [];
  const held = shelfHeld.get(path);
  if (held && Date.now() - held.at < SHELF_TTL) return held.rows;
  const page = await anonRead(path);
  const rows = Array.isArray(page?.results) ? page.results.slice(0, SHELF_ROWS) : [];
  if (rows.length) shelfHeld.set(path, { rows, at: Date.now() });
  return rows;
}
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://social-media-idea.vercel.app').replace(/\/$/, '');

const DEFAULT_IMAGE = `${SITE_URL}/exposing-icon.png`;
const DESCRIPTION = 'Photos, clips and stories from your corner of the world, on Exposing.';

const clip = (value: string | undefined | null, max = 180): string => {
  const text = (value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function card(title: string, description: string, path: string, images: string[], type: 'article' | 'profile' | 'website'): Metadata {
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

/** The standing shelves, in the same shape as a post's card.
 *
 *  They used to carry nothing of their own, so `/marketplace`, `/video`, `/explore` and
 *  `/people` all arrived at Google with the home page's title, the home page's description
 *  and, worst of the three, the home page's `og:url` inherited from the root metadata. Four
 *  addresses that each describe themselves as the same page are read as duplicates of it,
 *  and the duplicate is the one a search engine declines to add. A shelf now names itself and
 *  points its canonical at its own address. */
export function shelfMetadata(path: string, title: string, description: string): Metadata {
  return card(title, description, path, [], 'website');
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
  const { row } = await readOnce(`/api/posts/${id}/`);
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

/** The post a reel address points at. Kept here because the metadata and the page body have to
 *  agree on it, and a page that 404s a live clip is worse than the soft 404 it fixed. */
export const reelPostId = (key: string): string =>
  (key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : key);

/** `/post/<id>/media/<n>`: the page the photo viewer's share button hands over, so
 *  the card carries the slide on screen rather than whatever the post starts with. */
export async function mediaMetadata(id: string, index: number): Promise<Metadata> {
  const { row } = await readOnce(`/api/posts/${id}/`);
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
  const { row } = await readOnce(`/api/posts/${reelPostId(key)}/`);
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
  const { row } = await readOnce(`/api/profiles/${username}/`);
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

/** `/u/<name>/followers` and `/u/<name>/following`.
 *
 *  These two doors carried the root metadata, so every one of them told Google it was the home
 *  page, and the HTML behind it was a heading with nothing under it. A circle is its own page
 *  now: it names the person it belongs to, states the tally the profile row answers with, and
 *  points its canonical at its own address. */
export async function circleMetadata(username: string, kind: 'followers' | 'following'): Promise<Metadata> {
  const { row } = await readOnce(`/api/profiles/${username}/`);
  const path = `/u/${username}/${kind}`;
  if (!row) {
    return card(
      kind === 'followers' ? `Followers of @${username} on Exposing` : `Accounts @${username} follows on Exposing`,
      DESCRIPTION, path, [], 'website',
    );
  }
  const who = clip(row.name || username, 40);
  const tally = Number(row[kind]) || 0;
  const crowd = `${tally} ${tally === 1 ? 'account' : 'accounts'}`;
  return card(
    clip(kind === 'followers'
      ? `${who}'s followers on Exposing (@${row.username || username})`
      : `Accounts ${who} follows on Exposing (@${row.username || username})`, 90),
    kind === 'followers'
      ? `${crowd} follow ${who} on Exposing.`
      : `${who} follows ${crowd} on Exposing.`,
    path, [abs(row.avatar_url)], 'website',
  );
}

export async function listingMetadata(id: string): Promise<Metadata> {
  const { row } = await readOnce(`/api/marketplace/${id}/`);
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
