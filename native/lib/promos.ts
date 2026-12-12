import { useEffect, useReducer } from 'react';
import { api } from './api';

/**
 * The campaigns this seat ordered, kept in one place the way the site keeps them in
 * its store, because the owner's menu is built from them before it offers a door: a
 * post already under a campaign is not bought twice, one order waits with the desk at
 * a time across the whole account, and an edit under a running campaign is refused at
 * the server. The site reads them with the session; a phone has no such round trip, so
 * the first card that needs the answer asks once and every card after it reads the same
 * rows.
 */

export interface PromoRow {
  id: number;
  target_type: 'post' | 'listing';
  target_id: string | number;
  status: string;
  ends_at?: string | null;
  package?: string;
  budget?: number;
}

let rows: PromoRow[] = [];
/** The seat the rows belong to: signing in as someone else costs a fresh read. */
let seat = '';
let read = false;
let reading = false;
/** When the rows were last the desk's answer. A decision made in the console is not here. */
let readAt = 0;
/**
 * How long an answer is worth trusting. A rejection or an approval lands on the desk's side
 * between one look and the next, and the phone has no live wire to be told about it, so a
 * card asks again rather than holding a post on a campaign that stopped existing. Twenty
 * seconds is long enough that reading a shelf of cards costs one request, and short enough
 * that a reader who goes and comes back is told the truth.
 */
const STALE = 20000;

const wakes = new Set<() => void>();

/** The campaign answers land while cards are being mounted mid-scroll; one pass instead of one per answer. */
let wakePending = false;
function wake(): void {
  if (wakePending) return;
  wakePending = true;
  setTimeout(() => {
    wakePending = false;
    for (const fn of [...wakes]) fn();
  }, 100);
}

/**
 * Re-renders the cards that are looking at a campaign while its answer lands. A card
 * that is not the author's own never reads these rows, so it passes `false` and never
 * joins the room: a desk answer landing re-renders the author's rows, not the shelf.
 */
export function usePromos(when = true): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!when) return undefined;
    wakes.add(bump);
    return () => { wakes.delete(bump); };
  }, [when, bump]);
}

/**
 * The campaigns this seat holds, read again once the answer has gone stale. Every caller is
 * a card that is about to build its menu off these rows, so a fresh card on the shelf costs
 * nothing and an owner opening their own menu is never asked to leave the app to find out
 * what the desk did.
 */
export async function pullPromos(seatId: string | number, force = false): Promise<void> {
  if (reading) return;
  if (seat !== String(seatId)) {
    seat = String(seatId);
    rows = [];
    read = false;
    readAt = 0;
  }
  if (read && !force && Date.now() - readAt < STALE) return;
  reading = true;
  try {
    const page = await api.get<{ results?: PromoRow[] }>('/api/promotions/');
    rows = page?.results || [];
    read = true;
    readAt = Date.now();
  } catch {
    // A door that will not answer leaves every door open rather than shutting them:
    // the server still refuses what it refuses, and a grey menu would be a lie.
  } finally {
    reading = false;
    wake();
  }
}

/**
 * A campaign page the wallet already read, handed to the cards. One door answers both
 * shelves, so opening the wallet is enough to turn a rejected campaign's menu back over.
 * The wallet's page is the full serializer; only the fields the menu reads are kept.
 */
export const absorbPromos = (next: Record<string, any>[]): void => {
  rows = next.map(row => ({
    id: Number(row.id),
    target_type: row.target_type === 'listing' ? 'listing' : 'post',
    target_id: row.target_id,
    status: row.status || 'pending',
    ends_at: row.ends_at ?? null,
    package: row.package || '',
    budget: row.budget,
  }));
  read = true;
  readAt = Date.now();
  wake();
};

/**
 * Forget that an answer was ever read. An order the desk refused, or a campaign the member
 * just ended, is a fact about rows this cache may be holding the wrong side of, and the next
 * look should be a real one rather than the number from before the act.
 */
export const invalidatePromos = (): void => {
  read = false;
  readAt = 0;
};

/** A campaign that still holds its target: waiting, running, or paused mid-run. */
const held = (row: PromoRow): boolean => {
  if (row.status !== 'pending' && row.status !== 'active' && row.status !== 'paused') return false;
  return !row.ends_at || new Date(row.ends_at).getTime() > Date.now();
};

/** The open campaign on one of this account's posts, which is what freezes the card. */
export const openPromo = (postId: number): PromoRow | undefined =>
  rows.find(p => p.target_type === 'post' && String(p.target_id) === String(postId) && held(p));

/** The row a placed order answers with, so the menu knows the card is held at once. */
export const addPromo = (row: PromoRow): void => {
  rows = [row, ...rows.filter(p => p.id !== row.id)];
  read = true;
  readAt = Date.now();
  wake();
};

/**
 * A campaign the member ended, cancelled or paused inside the app, written over the row the
 * wallet already has. The stage goes in place rather than the shelf being forgotten, because
 * the reader would otherwise watch their own menu change under their finger while a re-read
 * was on its way.
 */
export const patchPromoRow = (id: string | number, status: string): void => {
  const key = String(id);
  if (!rows.some(p => String(p.id) === key)) return;
  rows = rows.map(p => (String(p.id) === key ? { ...p, status } : p));
  wake();
};
