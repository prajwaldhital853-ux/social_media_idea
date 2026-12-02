import { useEffect, useReducer } from 'react';
import { ApiError, api } from './api';

/**
 * The two things a feed card needs to know about people other than itself: whether
 * this seat already follows the author, and whether the post is on the saved shelf.
 *
 * Both live here rather than on the card because the site keeps them in one store
 * shared by every card: a follow tapped on the third row has to disappear from the
 * eleventh row's button too, and the saved shelf is one list the whole page reads.
 */

export interface GraphCell {
  follow: 'none' | 'pending' | 'following';
  blocked: boolean;
  /** Whether they already follow this seat: the profile's button reads "Follow back". */
  follows_me?: boolean;
}

const cells = new Map<string, GraphCell>();
/** Asked once per name: a page of ten posts from four authors is four calls, not forty. */
const asked = new Set<string>();
const saves = new Set<number>();
let savesRead = false;

const wakes = new Set<() => void>();

function wake(): void {
  for (const fn of [...wakes]) fn();
}

/** Re-renders whatever is mounted while a card's neighbour changes its state. */
export function useGraph(): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    wakes.add(bump);
    return () => { wakes.delete(bump); };
  }, [bump]);
}

export const cellFor = (username: string): GraphCell | undefined => cells.get(username);

/**
 * The one door that answers both halves at once. A guest is refused there, so this
 * is only ever called for a seat that exists; a failed read is forgotten so a later
 * card on the same author gets another chance.
 */
export function askGraph(username: string): void {
  if (!username || cells.has(username) || asked.has(username)) return;
  asked.add(username);
  api.get<{ state?: string; blocked?: boolean; follows_me?: boolean }>(`/api/follows/state/${username}/`)
    .then((row) => {
      const state = row?.state;
      cells.set(username, {
        follow: state === 'accepted' ? 'following' : state === 'pending' ? 'pending' : 'none',
        blocked: row?.blocked === true,
        follows_me: row?.follows_me === true,
      });
      wake();
    })
    .catch(() => { asked.delete(username); });
}

export function setGraph(username: string, next: GraphCell): void {
  cells.set(username, next);
  wake();
}

/**
 * The button's other half: an unfollow, or a request taken back. The pill drops
 * the moment the tap lands and comes back if the server says no.
 */
export async function tapUnfollow(
  username: string,
  onRefused: (message: string) => void,
): Promise<void> {
  const before = cells.get(username);
  cells.set(username, {
    follow: 'none',
    blocked: before?.blocked === true,
    follows_me: before?.follows_me,
  });
  wake();
  try {
    await api.del(`/api/follows/${username}/`);
  } catch (err) {
    if (before) { cells.set(username, before); wake(); }
    onRefused(err instanceof ApiError ? err.detail : 'Could not update follow.');
  }
}

/**
 * A seat that ends takes its answers with it. The pill on a card is the reader's own
 * relationship, so a page left holding "Following" after a sign-out would be a lie
 * the next person has to scroll past.
 */
export function clearGraph(): void {
  cells.clear();
  asked.clear();
  wake();
}

/** One tap on the card's Follow. The button goes away the moment it lands. */
export async function tapFollow(
  username: string,
  onRefused: (message: string) => void,
): Promise<void> {
  const before = cells.get(username)?.follow || 'none';
  cells.set(username, { follow: 'pending', blocked: cells.get(username)?.blocked === true });
  wake();
  try {
    const row = await api.post<{ status?: string }>('/api/follows/', { username });
    cells.set(username, {
      follow: row?.status === 'pending' ? 'pending' : 'following',
      blocked: cells.get(username)?.blocked === true,
    });
    wake();
  } catch (err) {
    cells.set(username, { follow: before, blocked: cells.get(username)?.blocked === true });
    wake();
    onRefused(err instanceof ApiError ? err.detail : 'Could not update follow.');
  }
}

export const isSaved = (postId: number): boolean => saves.has(postId);

/**
 * The post row carries no saved flag, so the bookmark on a card is seeded from the
 * shelf itself — once, and only for a seat that exists.
 */
export function readSaves(): void {
  if (savesRead) return;
  savesRead = true;
  api.get<{ results?: { id: unknown }[] }>('/api/saved/posts/')
    .then((page) => {
      saves.clear();
      for (const row of page?.results || []) saves.add(Number(row.id));
      wake();
    })
    .catch(() => { savesRead = false; });
}

export function clearSaves(): void {
  saves.clear();
  savesRead = false;
  wake();
}

/** The bookmark, flipped on the spot and handed back if the server says no. */
export async function flipSave(
  postId: number,
  onRefused: (message: string) => void,
): Promise<void> {
  const was = saves.has(postId);
  if (was) saves.delete(postId); else saves.add(postId);
  wake();
  try {
    if (was) await api.del(`/api/saved/posts/${postId}/`);
    else await api.post('/api/saved/posts/', { post: String(postId) });
  } catch (err) {
    if (was) saves.add(postId); else saves.delete(postId);
    wake();
    onRefused(err instanceof ApiError ? err.detail : 'Could not save.');
  }
}
