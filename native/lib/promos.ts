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

const wakes = new Set<() => void>();

function wake(): void {
  for (const fn of [...wakes]) fn();
}

/** Re-renders the cards that are looking at a campaign while its answer lands. */
export function usePromos(): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    wakes.add(bump);
    return () => { wakes.delete(bump); };
  }, [bump]);
}

export async function pullPromos(seatId: string | number): Promise<void> {
  if (reading) return;
  if (seat !== String(seatId)) {
    seat = String(seatId);
    rows = [];
    read = false;
  }
  if (read) return;
  reading = true;
  try {
    const page = await api.get<{ results?: PromoRow[] }>('/api/promotions/');
    rows = page?.results || [];
    read = true;
  } catch {
    // A door that will not answer leaves every door open rather than shutting them:
    // the server still refuses what it refuses, and a grey menu would be a lie.
  } finally {
    reading = false;
    wake();
  }
}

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
  wake();
};
