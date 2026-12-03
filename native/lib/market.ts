import { ApiError, api, mediaUrl } from './api';
import type { NoticeRow } from './feed';

/**
 * The offers the app has read, shaped the way the site shapes them, and the two
 * things a listing page needs beyond its own row: how many offers a seller has on
 * the shelf this session walked, and which of them this seat bookmarked.
 *
 * The count is deliberately the session's own number. The site answers "3 Listings"
 * out of the pages the reader has already pulled, not out of a door, and a copy of
 * that behaviour has to be built the same way.
 */

export interface ListingShot {
  id: number;
  src: string;
  position: number;
}

export interface Listing {
  id: number;
  sellerId: number;
  title: string;
  desc: string;
  price: number;
  category: string;
  location: string;
  media: ListingShot[];
  ts: number;
  status: 'active' | 'sold' | 'hidden' | 'removed';
  /** What staff said publicly about this offer, newest first. */
  notices: NoticeRow[];
  promoted: boolean;
  promoId?: number;
  /** The bought run's own state, so the seller's doors know when they are held. */
  promoStatus?: string;
  promoEnds?: number;
  condition?: string;
  sellerName?: string;
  sellerUsername?: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const int = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);

export function mapListing(row: Record<string, unknown>): Listing {
  const shots = ((row.images || []) as Record<string, unknown>[])
    .map((i, at) => ({
      id: int(i.id),
      src: mediaUrl(str(i.url)) || '',
      position: i.position === undefined ? at : int(i.position),
    }))
    .filter(s => !!s.src);
  const one = mediaUrl(str(row.image_url));
  const media = shots.length
    ? shots
    : one
      ? [{ id: 0, src: one, position: 0 }]
      : [];
  const promo = row.promo as Record<string, unknown> | undefined;
  const raw = str(row.status);
  return {
    id: int(row.id),
    sellerId: int(row.seller),
    title: str(row.title),
    desc: str(row.description),
    price: Number(row.price) || 0,
    category: str(row.category) || 'Other',
    location: str(row.location),
    media,
    ts: Date.parse(str(row.created_at)) || Date.now(),
    status: raw === 'sold' || raw === 'hidden' || raw === 'removed' ? (raw as Listing['status']) : 'active',
    notices: ((row.notices || []) as Record<string, unknown>[]).map(n => ({
      text: str(n.text),
      reason: str(n.reason) || undefined,
      by: str(n.by) || undefined,
    })),
    promoted: row.promoted === true,
    promoId: promo ? int(promo.id) : undefined,
    promoStatus: promo ? str(promo.status) || undefined : undefined,
    promoEnds: promo ? Date.parse(str(promo.ends_at)) || undefined : undefined,
    condition: str(row.condition) || undefined,
    sellerName: str(row.seller_name) || undefined,
    sellerUsername: str(row.seller_username) || undefined,
  };
}

const shelf = new Map<number, Listing>();

/** The site's cache, filled by whichever page handed over the rows. */
export function rememberListings(rows: Listing[]): void {
  for (const l of rows) shelf.set(l.id, l);
}

export const cachedListing = (id: number): Listing | undefined => shelf.get(id);

/** `N Listings`, counted the way the site counts it: what is still on the table. */
export function sellerShelfCount(sellerId: number): number {
  let n = 0;
  for (const l of shelf.values()) {
    if (l.sellerId === sellerId && (l.status === 'active' || l.status === 'sold')) n += 1;
  }
  return n;
}

export function forgetShelf(): void {
  shelf.clear();
  saves.clear();
  savesRead = false;
}

const saves = new Set<number>();
let savesRead = false;

/**
 * The bookmark shelf, read once for a seat. A taken-down offer leaves the shelf at
 * the server's door, so nothing here has to second-guess which ids come back.
 */
export async function readListingSaves(): Promise<void> {
  if (savesRead) return;
  savesRead = true;
  try {
    const page = await api.get<{ results?: Record<string, unknown>[] }>('/api/saved/listings/');
    saves.clear();
    for (const row of page?.results || []) saves.add(int(row.id));
  } catch {
    savesRead = false;
  }
}

export const isListingSaved = (id: number): boolean => saves.has(id);

const lefts = new Set<(id: number) => void>();

/** The saved shelf keeps its own rows, so it asks to hear when one is unsaved. */
export function onListingUnsave(fn: (id: number) => void): () => void {
  lefts.add(fn);
  return () => { lefts.delete(fn); };
}

/** The bookmark, flipped on the spot and handed back if the server says no. */
export async function flipListingSave(
  id: number,
  onRefused: (message: string) => void,
): Promise<boolean> {
  const was = saves.has(id);
  if (was) saves.delete(id); else saves.add(id);
  try {
    if (was) {
      await api.del(`/api/saved/listings/${id}/`);
      for (const fn of [...lefts]) fn(id);
    } else {
      await api.post('/api/saved/listings/', { listing: String(id) });
    }
  } catch (err) {
    if (was) saves.add(id); else saves.delete(id);
    onRefused(err instanceof ApiError ? err.detail : 'Could not save.');
    // The shelf rolled back, so the answer the page paints with is the old one.
    return was;
  }
  return !was;
}

/** The categories the desk keeps, in the order the site's dropdown prints them. */
export async function readCategories(): Promise<string[]> {
  try {
    const row = await api.get<{ results?: unknown[] }>('/api/marketplace/categories/');
    return (row?.results || []).map(str).filter(Boolean);
  } catch {
    return [];
  }
}
