import type { MetadataRoute } from 'next';
import { SITE_URL, anonRead } from '@/lib/og';

/**
 * The site's own map of the pages a stranger is allowed to read.
 *
 * Nothing here is decided twice. The rows come from one door that asks the same visibility
 * helpers the feed, the people search and the marketplace grid already answer with, so a
 * draft, a taken-down row, a followers-only caption and a closed account are missing from
 * this file for exactly the reason they are missing from a page. A map that promises a URL a
 * crawler is refused at is worse than a shorter map.
 *
 * Written when it is asked for rather than at build, because a build on this box happens
 * before the containers are linked and has no rows to read: a map frozen at that moment would
 * carry whoever was posted the day the site last happened to be rebuilt.
 */
export const dynamic = 'force-dynamic';

/** The door's own shape, so a new kind of page costs one loop here and nothing in the API. */
const INDEX_DOOR = '/api/seo/index/';

/** How long one answer is held. A crawler returns daily, and a rebuild on every visit would
 *  spend a round of database reads to move the same numbers. */
const FRESH_MS = 6 * 60 * 60 * 1000;

type Entry = MetadataRoute.Sitemap[number];

const date = (value: unknown): Date | undefined => {
  const at = value ? new Date(String(value)) : null;
  return at && !Number.isNaN(at.getTime()) ? at : undefined;
};

const entry = (
  path: string,
  changeFrequency: Entry['changeFrequency'],
  priority: number,
  lastModified?: Date,
): Entry => ({
  url: `${SITE_URL}${path}`,
  changeFrequency,
  priority,
  ...(lastModified ? { lastModified } : {}),
});

/** The pages that exist whether or not anybody has posted today. The member-only doors are
 *  left off and ruled out in robots.txt, because each one paints an empty frame to a
 *  stranger, and an empty frame in an index reads as a doorway. */
const standing = (): Entry[] => [
  entry('/', 'daily', 1),
  entry('/explore', 'daily', 0.9),
  entry('/video', 'daily', 0.9),
  entry('/marketplace', 'daily', 0.9),
  entry('/people', 'weekly', 0.7),
  entry('/contact', 'monthly', 0.4),
  entry('/login', 'monthly', 0.3),
  entry('/signup', 'monthly', 0.3),
  entry('/legal/privacy', 'yearly', 0.2),
  entry('/legal/terms', 'yearly', 0.2),
  entry('/legal/user-policy', 'yearly', 0.2),
  entry('/legal/cookies', 'yearly', 0.2),
  entry('/legal/refund-policy', 'yearly', 0.2),
];

async function build(): Promise<{ rows: Entry[]; found: number }> {
  const rows = standing();
  const index = await anonRead(INDEX_DOOR);
  if (!index) return { rows, found: 0 };

  const seen = new Set(rows.map(row => row.url));
  const add = (row: Entry) => {
    if (seen.has(row.url)) return;
    seen.add(row.url);
    rows.push(row);
  };

  const touched = new Map<string, Date | undefined>();
  for (const post of index.posts || []) {
    if (!post?.id) continue;
    touched.set(String(post.id), date(post.at));
    add(entry(`/post/${post.id}`, 'weekly', 0.6, date(post.at)));
  }

  // A clip has its own address because it has its own player, and `/video` is the shelf it
  // belongs to. A post carries one entry per clip slot.
  for (const reel of index.reels || []) {
    if (!reel) continue;
    const post = String(reel).slice(0, String(reel).lastIndexOf('-'));
    add(entry(`/video/${reel}`, 'weekly', 0.7, touched.get(post)));
  }

  for (const username of index.profiles || []) {
    if (username) add(entry(`/u/${username}`, 'daily', 0.7));
  }

  for (const listing of index.listings || []) {
    if (listing?.id) add(entry(`/marketplace/${listing.id}`, 'weekly', 0.8, date(listing.at)));
  }

  return {
    rows,
    found: (index.posts?.length || 0) + (index.profiles?.length || 0) + (index.listings?.length || 0),
  };
}

let held: Entry[] | null = null;
let heldAt = 0;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (held && Date.now() - heldAt < FRESH_MS) return held;
  const { rows, found } = await build();
  // A read that answered nothing is tried again on the next call rather than kept for six
  // hours, so a restart taken while the API was still booting cannot strand the map on the
  // thirteen pages that never change.
  if (found) {
    held = rows;
    heldAt = Date.now();
  }
  return rows;
}
