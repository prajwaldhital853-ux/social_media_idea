'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { api, API_ENABLED } from './api';
import {
  mapCoinRequest, mapComment, mapGroup, mapLedger, mapListing, mapMessage, mapNotification, mapPerson,
  mapPost, mapPromotion, reactionsOfComment, reactionsOfPost, idOf,
} from './dto';
import { Fragment, merge } from './store';
import { Database, User } from './types';

/**
 * Server-backed lists.
 *
 * A list is a keyset-paginated endpoint whose rows are merged into the `db`
 * cache; the hook keeps only the ordered ids and the cursor per (key, query),
 * so screens render entities from the cache and paginate from the server.
 */

export type Query = Record<string, string | number | boolean | null | undefined>;

/** How a re-read of page one treats the rows already on screen. */
type Mode = 'append' | 'refresh' | 'reload' | 'rebuild';

export interface ListDef {
  path: string;
  frag: (rows: any[]) => Fragment;
  ids?: (rows: any[]) => string[];
  /**
   * What the page says outside its rows — a room's name, who runs it. The rows
   * alone cannot answer that, and a thread screen that had to ask for the head
   * separately would paint a nameless header for one frame on every open.
   */
  envelope?: (page: any) => Fragment;
}

export interface ListState {
  ids: string[];
  cursor: string | null;
  loaded: boolean;
  done: boolean;
  loading: boolean;
  /** Deeper pages than page one are open, so the cursor points past the head. */
  deep: boolean;
  /** A re-read of page one while the previous rows stay on screen. */
  refreshing: boolean;
  error: string | null;
  /** When page one last was answered, so a screen can pair "I have now seen the
   *  newest rows" with the reading that showed them to it. */
  pulled: number;
  /** How many of `ids` came from the last page-one answer, so a quiet re-read of
   *  the head can tell it apart from the pages the reader pulled underneath. */
  head: number;
}

const IDLE: ListState = { ids: [], cursor: null, loaded: false, done: false, deep: false, loading: false, refreshing: false, error: null, pulled: 0, head: 0 };

const states = new Map<string, ListState>();
/** The page request each list is answering right now, so a second question can wait on it instead of being dropped. */
const inflight = new Map<string, Promise<void>>();
/** When each list last answered page one, so a screen returning to it knows whether the answer is stale. */
const pulledAt = new Map<string, number>();
/**
 * The top-up a busy list could not take. A bell that lands while a read is already
 * running used to be thrown away, and the column then sat on yesterday's head until
 * the next beat, which is what a reader feels as the message page lagging the chat.
 */
const queued = new Map<string, { def: ListDef; query?: Query }>();
/**
 * When each inbox row last spoke, as the bell said it rather than as the column read
 * it. The mail that landed a second ago has to sit at the head the moment it is
 * announced, not after the re-read of the list answers.
 */
const rangAt = new Map<string, number>();
const listeners = new Set<() => void>();
let apply: ((frag: Fragment) => void) | null = null;

export function bindListCache(fn: (frag: Fragment) => void): () => void {
  apply = fn;
  return () => { if (apply === fn) apply = null; };
}

function emit(): void {
  listeners.forEach(l => l());
}

function set(key: string, patch: Partial<ListState>): void {
  states.set(key, { ...(states.get(key) || IDLE), ...patch });
  emit();
}

function stateKey(key: string, query?: Query): string {
  const params = new URLSearchParams();
  // Sorted, so the same filter written in any order names the same list.
  Object.entries(query || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .forEach(([k, v]) => params.set(k, String(v)));
  const qs = params.toString();
  return qs ? `${key}?${qs}` : key;
}

function snapshot(key: string): ListState {
  return states.get(key) || IDLE;
}

export function forgetLists(prefix?: string): void {
  Array.from(states.keys()).forEach(key => {
    if (!prefix || key === prefix || key.startsWith(`${prefix}?`)) {
      states.delete(key);
      pulledAt.delete(key);
    }
  });
  // The moments a bell left behind belong to this seat's threads, not to the next one.
  if (!prefix) rangAt.clear();
  emit();
}

/**
 * List defs are written as endpoint paths (`/feed/`); the HTTP client speaks
 * full `/api/*` paths, so every page request is normalised here rather than at
 * the dozen call sites that would otherwise have to remember the prefix.
 */
function apiPath(path: string): string {
  if (path.startsWith('/api/')) return path;
  return `/api${path.startsWith('/') ? path : `/${path}`}`;
}

function fetchPage(key: string, def: ListDef, query: Query | undefined, cursor: string | null, mode: Mode = 'append'): Promise<void> {
  const run = runPage(key, def, query, cursor, mode);
  inflight.set(key, run);
  void run.finally(() => {
    if (inflight.get(key) === run) inflight.delete(key);
    const asked = queued.get(key);
    if (!asked) return;
    queued.delete(key);
    // The re-read a busy list could not take is asked again through the same door, so a
    // page-two tap that happened to be running at that moment does not swallow it — it
    // waits and lands after.
    void refreshAt(key, asked.def, asked.query);
  });
  return run;
}

async function runPage(key: string, def: ListDef, query: Query | undefined, cursor: string | null, mode: Mode): Promise<void> {
  // A demo build has no server of its own: fetching anyway would merge real
  // rows into the seeded cache and hand screens people the demo never had.
  const before = snapshot(key);
  if (!API_ENABLED) return;
  // The same later page must not be asked for twice by two taps. A re-read of
  // the head is a different question, though, and refusing a request for more
  // rows while that re-read was in flight is what threw the tap away: the
  // button looked dead for two or three tries, and it was never slow, it was
  // dropped.
  if (cursor ? before.loading : before.loading || before.refreshing) return;
  // A refresh is deliberately not a `loading` transition: `loading` is what
  // every screen reads to decide whether to show a skeleton, and re-running
  // the first page has to leave the rows already on screen alone.
  //
  // A rebuild is the opposite on purpose: it empties the list first, so the
  // screen trades the rows the reader was looking at for its own skeleton and
  // what lands underneath is the newest page. That is what makes releasing a
  // pull read as an answer rather than as a spinner that changed nothing.
  set(key, mode === 'append'
    ? { loading: true, error: null }
    : mode === 'rebuild'
      ? { ids: [], cursor: null, loaded: false, done: false, head: 0, deep: false, loading: true, refreshing: false, error: null }
      : { refreshing: true, error: null });
  try {
    const page = await api.get<{ results: any[]; next_cursor: string | null; has_more: boolean }>(
      apiPath(def.path),
      { ...(query || {}), cursor: cursor || undefined },
    );
    const rows = page.results || [];
    if (apply) {
      if (def.envelope) apply(def.envelope(page));
      apply(def.frag(rows));
    }
    const ids = (def.ids || (r => r.map(row => idOf(row.id))))(rows);
    const state = snapshot(key);
    const prev = state.ids;
    const now = Date.now();
    // A page-one answer says nothing about the pages the reader pulled underneath
    // it, so a background top-up keeps them. Dropping them is what makes an inbox
    // jump: the rows go, the document becomes shorter than the scroll position,
    // and a browser without scroll anchoring — every iPhone — clamps the window to
    // the new end. The reader is left at the head of a list they had read past.
    // A screen that asked for page one (`reload`) still gets exactly what it asked
    // for, and a rebuild starts the reading over on purpose.
    const topped = !cursor && mode === 'refresh';
    const kept = topped ? prev.slice(state.head).filter(id => !ids.includes(id)) : [];
    // And for the same reason the rows are kept: the cursor that reaches past them
    // is the reader's place in the list. Rewinding it to page two after every top-up
    // sent each following click back through pages they had already read, which is
    // what made one tap on "load older" look like it needed three.
    const deeper = topped && state.deep;
    set(key, {
      ids: cursor ? [...prev, ...ids.filter(id => !prev.includes(id))] : [...ids, ...kept],
      head: cursor ? state.head : ids.length,
      cursor: deeper ? state.cursor : (page.next_cursor || null),
      deep: cursor ? true : deeper,
      // Only a first page with nothing under it may answer for the end of the list.
      done: deeper ? state.done : !page.has_more,
      loaded: true,
      loading: false,
      refreshing: false,
      // Only a page-one answer is a reading of the head of the list, so only one
      // moves the stamp a screen waits on to call the new rows seen.
      pulled: cursor ? state.pulled : now,
    });
    // Only a page-one answer settles the question of how fresh a screen is. A
    // later page tells you nothing about whether the head of the list moved.
    if (!cursor) pulledAt.set(key, now);
  } catch (err: any) {
    const message = err?.message || 'Could not load this list.';
    // A rebuild emptied the rows on purpose, so a failed one puts back what the
    // reader was looking at and keeps quiet about it: the HTTP client has
    // already said the failure out loud, and an error line over a page that
    // still reads fine is worse than a page that is a beat stale.
    if (mode === 'rebuild' && before.ids.length) {
      set(key, { ids: before.ids, cursor: before.cursor, done: before.done, head: before.head, deep: before.deep, loaded: true, loading: false, refreshing: false, error: null });
      return;
    }
    // Rows that are already on screen outlive a failed re-read; only a list
    // that never answered at all is entitled to swap itself for an error line.
    set(key, before.ids.length
      ? { loading: false, refreshing: false, loaded: true, error: message }
      : { loading: false, refreshing: false, loaded: true, done: true, error: message });
  }
}

/**
 * The entry points below take a caller-facing list name and its filters; the
 * `*At` variants behind them take the already-composed state key, which is what
 * the hook holds. Composing twice would name a state nobody reads.
 */
function loadAt(sk: string, def: ListDef, query: Query | undefined): Promise<void> {
  return fetchPage(sk, def, query, null);
}

/** Top up the head quietly: whatever the reader had paged to underneath it stays on screen. */
function refreshAt(sk: string, def: ListDef, query: Query | undefined): Promise<void> {
  const state = snapshot(sk);
  // A second ask for the same reading is the same question, so it is folded into the
  // one that is already running rather than doubling the traffic.
  if (state.loading || state.refreshing) {
    if (!queued.has(sk)) queued.set(sk, { def, query });
    return inflight.get(sk) ?? Promise.resolve();
  }
  return fetchPage(sk, def, query, null, 'refresh');
}

/** Page one, asked for by name: the answer replaces the whole reading. */
function reloadAt(sk: string, def: ListDef, query: Query | undefined): Promise<void> {
  return fetchPage(sk, def, query, null, 'reload');
}

/** Re-read page one and let the screen redraw itself: the rows on the way out are cleared first. */
function rebuildAt(sk: string, def: ListDef, query: Query | undefined): Promise<void> {
  return fetchPage(sk, def, query, null, 'rebuild');
}

/**
 * How long page one is worth showing again as it stands. A screen that mounts
 * and unmounts inside a beat — a route swap, a drawer that opens the same list
 * twice — is not a reader who has been away long enough to expect an answer.
 */
const STALE_AFTER = 1500;

function isStale(sk: string): boolean {
  return Date.now() - (pulledAt.get(sk) ?? 0) >= STALE_AFTER;
}

/**
 * The lists a mounted screen is reading right now, and how many screens are
 * reading each. Pull-to-refresh lives at the shell, where it cannot know the
 * name of a single list on the page — this registry is what it asks instead,
 * so every section of every screen is re-pulled by the one gesture.
 */
const held = new Map<string, { def: ListDef; query?: Query; owners: number }>();

function hold(sk: string, def: ListDef, query?: Query): void {
  const entry = held.get(sk);
  if (entry) entry.owners += 1;
  else held.set(sk, { def, query, owners: 1 });
}

function release(sk: string): void {
  const entry = held.get(sk);
  if (!entry) return;
  entry.owners -= 1;
  if (entry.owners <= 0) held.delete(sk);
}

/**
 * The lists a wake from another tab must not rebuild. A reader who left the page for a
 * minute and came back to it did not ask for a new reading, and a list whose rows move
 * under a live thing on the screen — a reel still playing, a scroll position still held —
 * costs them more than the few seconds of staleness they were handed. Only the wake skips
 * these; a pull at the shell and a tap on the tab still rebuild whatever is listed.
 */
const sleepers = new Set<string>();

export function sleepThroughWake(key: string): () => void {
  sleepers.add(key);
  return () => { sleepers.delete(key); };
}

/** Re-pull every list on screen, each from page one. */
export function refreshHeldLists(wake = false): Promise<void> {
  const jobs = Array.from(held.entries())
    .filter(([sk]) => !wake || !sleepers.has(sk.split('?')[0]))
    .map(([sk, entry]) => rebuildAt(sk, entry.def, entry.query));
  return Promise.all(jobs).then(() => undefined);
}

/**
 * A screen whose headline number does not come from a paginated list — a
 * profile's real totals, a circle's counts — adds itself here, so the one pull
 * at the shell re-reads it too. Whatever it returns is waited on, and one screen
 * that fails does not stop the rest of the page.
 */
const pullers = new Set<(wake: boolean) => unknown>();

export function refreshPullers(wake = false): Promise<void> {
  return Promise.all(Array.from(pullers, fn => Promise.resolve().then(() => fn(wake)).catch(() => undefined)))
    .then(() => undefined);
}

/** Re-read what this screen holds outside of a list when the page is pulled open. */
export function usePull(fn: (wake: boolean) => unknown, enabled = true): void {
  const run = useRef(fn);
  run.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const job = (wake: boolean) => run.current(wake);
    pullers.add(job);
    return () => { pullers.delete(job); };
  }, [enabled]);
}

async function loadMoreAt(sk: string, def: ListDef, query: Query | undefined): Promise<void> {
  // A tap that lands while the head is being re-read waits for that answer and
  // then asks from where the list actually stands, instead of being dropped.
  const running = inflight.get(sk);
  if (running) await running.catch(() => undefined);
  const state = snapshot(sk);
  if (!state.loaded || state.loading || state.refreshing || state.done || !state.cursor) return;
  return fetchPage(sk, def, query, state.cursor);
}

export function loadList(key: string, def: ListDef, query?: Query): Promise<void> {
  return loadAt(stateKey(key, query), def, query);
}

/** Re-read page one in place: the rows on screen stay, and so do the pages below the head. */
export function refreshList(key: string, def: ListDef, query?: Query): Promise<void> {
  return refreshAt(stateKey(key, query), def, query);
}

export function loadMoreList(key: string, def: ListDef, query?: Query): Promise<void> {
  return loadMoreAt(stateKey(key, query), def, query);
}

/** A row leaves the reading, and with it the head it was counted in. */
function withoutId(state: ListState, id: string): Partial<ListState> {
  const at = state.ids.indexOf(id);
  return { ids: state.ids.filter(row => row !== id), head: at < state.head ? state.head - 1 : state.head };
}

/**
 * A row the server just created belongs in the list it came from: at the head
 * of a newest-first page, at the end of an oldest-first one. Without this the
 * comment you wrote would sit in the cache but never reach the screen.
 */
export function pushListRow(key: string, query: Query | undefined, id: string): void {
  if (!id) return;
  const sk = stateKey(key, query);
  const state = snapshot(sk);
  if (!state.loaded || state.ids.includes(id)) return;
  const oldest = query?.order === 'oldest';
  set(sk, oldest
    ? { ids: [...state.ids, id] }
    : { ids: [id, ...state.ids], head: state.head + 1 });
}

/**
 * The row that just spoke takes the head of the column, and the moment it spoke is
 * kept with it: the inbox sorts itself by each row's last word rather than by the
 * place a past read happened to leave it, so a thread answered a second ago leads
 * before the re-read of the list comes back.
 */
export function liftListRow(key: string, query: Query | undefined, id: string, ts = 0): void {
  if (!id) return;
  if (ts) rangAt.set(id, Math.max(rangAt.get(id) ?? 0, ts));
  const sk = stateKey(key, query);
  const state = snapshot(sk);
  if (!state.loaded) return;
  const at = state.ids.indexOf(id);
  if (at < 0) {
    set(sk, { ids: [id, ...state.ids], head: state.head + 1 });
    return;
  }
  // A row already parked at the front still needs the list to speak again: the moment
  // the screen sorts by moved, and an unchanged array would leave it buried.
  set(sk, { ids: at === 0 ? [...state.ids] : [id, ...state.ids.filter(row => row !== id)] });
}

export function removeListRow(key: string, query: Query | undefined, id: string): void {
  if (!id) return;
  const sk = stateKey(key, query);
  const state = snapshot(sk);
  if (!state.loaded || !state.ids.includes(id)) return;
  set(sk, withoutId(state, id));
}

/**
 * The server just deleted an entity whose id may be cached by any number of
 * lists: a profile page, a feed, a saved shelf. Rather than each screen knowing
 * where the row might live, this walks every list and drops the id wherever it
 * sits — lists only hold ids, so the matching row disappears from every screen
 * reading them.
 */
export function dropListRow(id: string): void {
  if (!id) return;
  let touched = false;
  states.forEach((state, sk) => {
    if (state.loaded && state.ids.includes(id)) {
      states.set(sk, { ...state, ...withoutId(state, id) });
      touched = true;
    }
  });
  if (touched) emit();
}

export function useList(key: string, def: ListDef, query?: Query, enabled = true) {
  const sk = stateKey(key, query);
  const defRef = useRef(def);
  defRef.current = def;
  const queryRef = useRef(query);
  queryRef.current = query;

  const state = useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    () => (enabled ? snapshot(sk) : IDLE),
    () => IDLE,
  );

  // While this screen is open it owns a reading of the list, so the shell's
  // pull-to-refresh re-pulls it. Counted, because two screens on one page can
  // read the same list and only the last one to leave should drop it.
  useEffect(() => {
    if (!enabled) return;
    hold(sk, defRef.current, queryRef.current);
    return () => release(sk);
  }, [sk, enabled]);

  // An exhausted list that came back with no rows has not finished reading: the
  // first thread, the first comment and the first post all arrive into exactly
  // that state, and a screen that refuses to ask again shows "nothing yet" for
  // the rest of the session. Re-armed once per mount, so an author who really
  // has nothing does not re-read on every scroll.
  const rearmed = useRef('');
  useEffect(() => {
    // Keyed on `loaded`, not just on mount: a list that is dropped while this
    // screen is open (marking a thread read forgets the inbox) has to come back
    // by itself, or the screen keeps showing a list nobody will ever refill.
    if (!enabled) return;
    if (!state.loaded) { void loadAt(sk, defRef.current, queryRef.current); return; }
    if (state.done && !state.ids.length && rearmed.current !== sk) {
      rearmed.current = sk;
      void loadAt(sk, defRef.current, queryRef.current);
    }
  }, [sk, enabled, state.loaded, state.done, state.ids.length]);

  // Walking away and coming back is not a reload. The ids this list settled on
  // live at module scope, so they outlive the screen that asked for them, and a
  // reader who leaves for the messages and returns to Home meets the rows they
  // left behind — a post that landed in between stays invisible until they pull
  // by hand. So a screen that mounts onto an aged page one asks again, quietly:
  // `refreshing` and not `loading` means the rows already on screen are kept
  // until the answer replaces them, rather than trading places with a skeleton.
  useEffect(() => {
    if (!enabled) return;
    const current = snapshot(sk);
    if (!current.loaded || current.loading || current.refreshing || !isStale(sk)) return;
    void refreshAt(sk, defRef.current, queryRef.current);
  }, [sk, enabled]);

  return {
    ids: state.ids,
    loading: state.loading,
    loaded: state.loaded,
    hasMore: enabled && !state.done,
    error: state.error,
    pulled: state.pulled,
    loadMore: () => (enabled ? loadMoreAt(sk, defRef.current, queryRef.current) : Promise.resolve()),
    reload: () => (enabled ? reloadAt(sk, defRef.current, queryRef.current) : Promise.resolve()),
  };
}

/** Row → fragment builders. Each mirrors what one screen needs in one round-trip. */

/**
 * The author embedded in a post, comment or listing row. Everything the row
 * leaves unanswered stays unanswered — `cards` and mapPerson then decide what
 * the cache may take.
 */
function authorCard(row: any): any {
  return {
    id: row.author ?? row.id,
    username: row.author_username ?? row.username,
    name: row.author_name ?? row.name,
    avatar_url: row.author_avatar_url ?? row.avatar_url,
    verified: row.author_verified ?? row.verified,
    is_private: row.author_is_private ?? row.is_private,
  };
}

/**
 * Collect the person cards one page embeds. Every screen finds people by
 * handle, so a card that cannot answer with one is a dead entry — and worse, a
 * record that makes those lookups throw for the whole cache. Rows that carry no
 * card at all (a system notification, an anonymous listing) contribute nothing.
 */
function cards(rows: any[], card: (row: any) => any): User[] {
  return rows.map(card).filter(c => c && c.username).map(mapPerson);
}

export function postsFragment(meId: string | null): (rows: any[]) => Fragment {
  return rows => ({
    posts: rows.map(mapPost),
    users: cards(rows, authorCard),
    reactions: meId ? rows.flatMap(row => reactionsOfPost(row, meId)) : [],
    promotions: rows.filter(row => row.promo).map(mapPromotion),
    me: meId,
  });
}

export function commentsFragment(meId: string | null): (rows: any[]) => Fragment {
  return rows => ({
    comments: rows.map(mapComment),
    users: cards(rows, authorCard),
    reactions: meId ? rows.flatMap(row => reactionsOfComment(row, meId)) : [],
    me: meId,
  });
}

export function usersFragment(rows: any[]): Fragment {
  return { users: cards(rows, row => row) };
}

/**
 * One page of a conversation. The two participants are already known, so the
 * rows carry no person cards — a username-only card would overwrite a real
 * display name with a handle.
 */
export function threadFragment(meId: string, otherId: string): (rows: any[]) => Fragment {
  return rows => ({ messages: rows.map(row => mapMessage(row, meId, otherId)) });
}

/**
 * The inbox answers one row per conversation, and its unread count describes the
 * conversation — so the count rides along on that row's last message. A room's row
 * carries a `group` instead of a `user`, and its words belong to the room rather
 * than to a pair, so the message row is mapped with the room id and no `to`.
 */
export function inboxFragment(meId: string): (rows: any[]) => Fragment {
  return rows => ({
    messages: rows.filter(row => row.last_message && (row.user || row.group)).map(row => ({
      ...mapMessage(
        row.last_message, meId,
        row.group ? '' : idOf(row.user && row.user.id),
        row.group ? idOf(row.group.id) : undefined,
      ),
      unread: Number(row.unread) || 0,
    })),
    users: cards(rows, row => row.user),
    groups: rows.filter(row => row.group).map(row => mapGroup(row.group)),
  });
}

/**
 * The inbox row's name. A thread is filed under the person, a room under its own
 * row with a `g` in front, because the two id spaces overlap completely and a
 * room numbered 7 would otherwise be the same row as member 7.
 */
export function inboxKey(row: any): string {
  if (row.group) return `g${idOf(row.group.id)}`;
  return idOf(row.user && row.user.id);
}

/** The newest moment this row is known to have spoken by. */
export function rangAtTs(key: string): number {
  return rangAt.get(key) ?? 0;
}

/**
 * The inbox def in one place: the messages screen reads through it, and the
 * read receipt refreshes through it. Two copies would drift, and a def that
 * names the rows differently than the screen does yields an empty list.
 */
export function inboxListDef(meId: string): ListDef {
  return {
    path: '/messages/inbox/',
    frag: inboxFragment(meId),
    ids: rows => rows.map(inboxKey),
  };
}

/**
 * One page of a room. The members arrive with the room's own info read, so a
 * page of words carries no person cards — the same rule the pair's thread keeps.
 */
export function groupThreadFragment(meId: string, roomId: string): (rows: any[]) => Fragment {
  return rows => ({ messages: rows.map(row => mapMessage(row, meId, '', roomId)) });
}

/** The def for one room's thread, name and all: the page's own `group` row is the head. */
export function groupThreadListDef(meId: string, roomId: string): ListDef {
  return {
    path: `/messages/groups/${roomId}/`,
    frag: groupThreadFragment(meId, roomId),
    envelope: page => (page && page.group ? { groups: [mapGroup(page.group)] } : {}),
  };
}

/**
 * What a room's own page says: every member, and who runs it. The add, remove,
 * hand-over and leave doors all answer with the same envelope, so one read of it
 * settles the whole member list rather than only the faces a card shows.
 */
export function groupInfoFragment(page: any): Fragment {
  if (!page || !page.group) return {};
  const members = Array.isArray(page.members) ? page.members : null;
  const group = mapGroup(page.group, members);
  return {
    groups: [group],
    users: [...(members || []).map(mapPerson), ...(group.faces || []), ...(group.adminCard ? [group.adminCard] : [])]
      .filter((u: User) => u && u.username),
  };
}

export function listingsFragment(rows: any[]): Fragment {
  return {
    listings: rows.map(mapListing),
    // Only the keys the row answers for: a thin card must not reset a real profile.
    users: cards(rows, row => ({ id: row.seller, username: row.seller_username, name: row.seller_name })),
    // The advert a listing row carries is the same shape a feed card carries, and a
    // reader who opens the seller's chat from it has to be able to say which campaign
    // bought the visit. Without this the marketplace door labels the ad and then
    // forgets it, so the payer's message count never moves.
    promotions: rows.filter(row => row.promo).map(mapPromotion),
  };
}

export function notificationsFragment(rows: any[]): Fragment {
  return {
    notifications: rows.map(mapNotification),
    users: cards(rows, row => row.actor_card),
  };
}

/** The ledger is one person's own money, so every row belongs to the signed-in user. */
export function walletFragment(meId: string | null): (rows: any[]) => Fragment {
  return rows => ({ ledger: rows.map(row => mapLedger(row, meId || '')) });
}

export const coinRequestsFragment = (rows: any[]): Fragment => ({ coinRequests: rows.map(mapCoinRequest) });

export function promotionsFragment(rows: any[]): Fragment {
  return {
    promotions: rows.map(mapPromotion),
    users: cards(rows, row => row.owner_card),
  };
}

/**
 * The rows the page was built with, mapped through the same door its own list uses.
 *
 * `robots.txt` rules `/api/` out, so a crawler is refused at every door a screen reads through
 * and the HTML it judges would otherwise be an empty frame. The server reads the same anonymous
 * page and hands the rows down as a prop; this puts them in the shape the cache keeps.
 */
export function useServerSeed(rows: any[] | undefined, frag: (rows: any[]) => Fragment): Fragment | null {
  return useMemo(() => (rows && rows.length ? frag(rows) : null), [rows, frag]);
}

/**
 * The cache with those rows in it, and only while the browser's own read has nothing to show.
 *
 * Once the live list answers, the seed is dropped rather than merged: it was read at the moment
 * the HTML was written, and holding it underneath a screen whose counters move on a bell would
 * stamp yesterday's numbers back over today's on every render.
 */
export function useSeedCache(cache: Database, seed: Fragment | null, hold: boolean): Database {
  return useMemo(() => (hold && seed ? merge(cache, seed) : cache), [cache, seed, hold]);
}
