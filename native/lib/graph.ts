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
/** Who holds an ask waiting on this seat, and the row that answers it. The site reads
 *  both directions off its session graph; the app carries only the waiting asks, which
 *  is all a Confirm button needs to know. */
const asks = new Map<string, number>();
const saves = new Set<number>();
let savesRead = false;

/**
 * Subscribers are held by the key they read, not in one pot: a card answers for its own
 * author's pill and its own post's bookmark, so a follow answer that lands re-renders the
 * rows that author owns, not the shelf of mounted cards around them. The catch-all set
 * stays for a screen that reads cells for a list of names it does not fix at mount.
 */
const cellWakes = new Map<string, Set<() => void>>();
const saveWakes = new Map<number, Set<() => void>>();
const anyWakes = new Set<() => void>();

/**
 * A page of cards lands and every new author's follow answer calls this in the same
 * second, so the mounted cards would re-render once per answer while the reader is
 * mid-scroll. The answers land as a burst, so folding one short window of them into a
 * single pass costs a frame of delay and buys the scroll back.
 */
let wakePending = false;
const dueCells = new Set<string>();
const dueSaves = new Set<number>();
let dueAll = false;
function wake(): void {
  if (wakePending) return;
  wakePending = true;
  setTimeout(() => {
    wakePending = false;
    const names = [...dueCells];
    dueCells.clear();
    const ids = [...dueSaves];
    dueSaves.clear();
    const all = dueAll;
    dueAll = false;
    const run = (fn: () => void) => {
      try { fn(); } catch { /* one subscriber's throw is not the rest of them */ }
    };
    if (all) {
      for (const fn of [...anyWakes]) run(fn);
      for (const set of [...cellWakes.values()]) for (const fn of [...set]) run(fn);
      for (const set of [...saveWakes.values()]) for (const fn of [...set]) run(fn);
      return;
    }
    for (const name of names) {
      const set = cellWakes.get(name);
      if (set) for (const fn of [...set]) run(fn);
    }
    for (const id of ids) {
      const set = saveWakes.get(id);
      if (set) for (const fn of [...set]) run(fn);
    }
  }, 100);
}

const wakeCell = (username: string): void => { dueCells.add(username); wake(); };
const wakeSaves = (ids: number[]): void => { for (const id of ids) dueSaves.add(id); wake(); };
/** A change that lands on every reader's relationship at once: a seat ending. */
const wakeEverything = (): void => { dueAll = true; wake(); };

/** Re-renders only the cards whose author's pill this answer moves. */
export function useGraphCell(username: string): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!username) return undefined;
    let set = cellWakes.get(username);
    if (!set) { set = new Set(); cellWakes.set(username, set); }
    set.add(bump);
    return () => {
      set.delete(bump);
      if (!set.size && cellWakes.get(username) === set) cellWakes.delete(username);
    };
  }, [username, bump]);
}

/** Re-renders only the card whose bookmark moved, not every bookmark on the shelf. */
export function useGraphSaves(postId: number): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let set = saveWakes.get(postId);
    if (!set) { set = new Set(); saveWakes.set(postId, set); }
    set.add(bump);
    return () => {
      set.delete(bump);
      if (!set.size && saveWakes.get(postId) === set) saveWakes.delete(postId);
    };
  }, [postId, bump]);
}

/** Re-renders whatever is mounted while a card's neighbour changes its state. */
export function useGraph(): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    anyWakes.add(bump);
    return () => { anyWakes.delete(bump); };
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
      wakeCell(username);
    })
    .catch(() => { asked.delete(username); });
}

export function setGraph(username: string, next: GraphCell): void {
  cells.set(username, next);
  wakeCell(username);
}

/**
 * One name, read again. The phone has no live wire, so an edge the other side moved
 * (an ask answered on a laptop, a request taken back) stays in this store wearing its
 * old word until something forces the read. The bell list does that for the people it
 * shows, because a row that says "Requested" for a follow already accepted is a lie
 * the reader has to act on.
 */
export function refreshGraph(username: string): void {
  if (!username) return;
  asked.delete(username);
  cells.delete(username);
  askGraph(username);
}

/** The ask this seat is sitting on from that account, as the row that answers it. */
export const askFrom = (username: string): number | undefined => asks.get(username);

/** Replace the waiting set with what the server just said it is. */
export function rememberAsks(rows: { username: string; request_id: number }[]): void {
  const names = new Set([...asks.keys()]);
  asks.clear();
  for (const row of rows) {
    if (row.username && row.request_id) {
      asks.set(row.username, row.request_id);
      names.add(row.username);
    }
  }
  for (const name of names) wakeCell(name);
}

/**
 * Confirm or delete an ask from wherever it is being read.
 *
 * The username travels beside the row id because the id is a snapshot: the asker may
 * have withdrawn, or another device may have answered first, and the server resolves
 * the standing edge by the pair. Approving somebody answers their question only. It
 * never follows them back, which is a second decision on a second tap.
 */
export async function answerAsk(
  username: string,
  askId: number,
  yes: boolean,
  onRefused: (message: string) => void,
): Promise<boolean> {
  try {
    await api.post(`/api/follows/requests/${askId}/${yes ? 'accept' : 'decline'}/`, { username });
  } catch (err) {
    onRefused(err instanceof ApiError ? err.detail : 'Could not answer that request.');
    return false;
  }
  asks.delete(username);
  const before = cells.get(username);
  if (before) {
    // The pill's own answer is left standing: approving or refusing them says nothing
    // about whether this seat follows them.
    cells.set(username, { ...before, follows_me: yes });
  }
  wakeCell(username);
  return true;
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
  wakeCell(username);
  try {
    await api.del(`/api/follows/${username}/`);
  } catch (err) {
    if (before) { cells.set(username, before); wakeCell(username); }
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
  asks.clear();
  wakeEverything();
}

/** One tap on the card's Follow. The button goes away the moment it lands. */
export async function tapFollow(
  username: string,
  onRefused: (message: string) => void,
): Promise<void> {
  const before = cells.get(username)?.follow || 'none';
  cells.set(username, { follow: 'pending', blocked: cells.get(username)?.blocked === true });
  wakeCell(username);
  try {
    const row = await api.post<{ status?: string }>('/api/follows/', { username });
    cells.set(username, {
      follow: row?.status === 'pending' ? 'pending' : 'following',
      blocked: cells.get(username)?.blocked === true,
    });
    wakeCell(username);
  } catch (err) {
    cells.set(username, { follow: before, blocked: cells.get(username)?.blocked === true });
    wakeCell(username);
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
      const next = new Set<number>();
      for (const row of page?.results || []) next.add(Number(row.id));
      // Only the marks the answer actually moved wake their cards.
      const moved: number[] = [];
      for (const id of saves) if (!next.has(id)) moved.push(id);
      for (const id of next) if (!saves.has(id)) moved.push(id);
      saves.clear();
      for (const id of next) saves.add(id);
      if (moved.length) wakeSaves(moved);
    })
    .catch(() => { savesRead = false; });
}

export function clearSaves(): void {
  const gone = [...saves];
  saves.clear();
  savesRead = false;
  if (gone.length) wakeSaves(gone);
}

/**
 * The shelf's first page is all it seeds itself with, so a list that walked past it
 * hands the rest over: a bookmark on row fourteen of the saved page has to read as
 * filled, and its tap has to have something to take away.
 */
export function rememberSaves(ids: number[]): void {
  const added: number[] = [];
  for (const id of ids) {
    if (saves.has(id)) continue;
    saves.add(id);
    added.push(id);
  }
  if (added.length) wakeSaves(added);
}

const lefts = new Set<(postId: number) => void>();

/** The saved page keeps its own rows, so it asks to hear when one is unsaved. */
export function onPostUnsave(fn: (postId: number) => void): () => void {
  lefts.add(fn);
  return () => { lefts.delete(fn); };
}

/** The bookmark, flipped on the spot and handed back if the server says no. */
export async function flipSave(
  postId: number,
  onRefused: (message: string) => void,
): Promise<void> {
  const was = saves.has(postId);
  if (was) saves.delete(postId); else saves.add(postId);
  wakeSaves([postId]);
  try {
    if (was) {
      await api.del(`/api/saved/posts/${postId}/`);
      // The shelf this seat is reading loses the row, not just the mark on the card.
      for (const fn of [...lefts]) fn(postId);
    } else {
      await api.post('/api/saved/posts/', { post: String(postId) });
    }
  } catch (err) {
    if (was) saves.add(postId); else saves.delete(postId);
    wakeSaves([postId]);
    onRefused(err instanceof ApiError ? err.detail : 'Could not save.');
  }
}
