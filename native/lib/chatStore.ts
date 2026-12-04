import { useEffect, useSyncExternalStore } from 'react';
import { ApiError } from './api';
import {
  BAND_ROWS, chat, mapMessage, mapPerson, mergePerson, shiftKinds, uid,
  type ChatMsg, type ChatPerson, type Receipt,
} from './chat';
import type { ReactionKind } from './feed';

export interface InboxRow {
  person: ChatPerson;
  last: ChatMsg | null;
  unread: number;
  suggested?: boolean;
}

interface Paging {
  cursor: string | null;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  error: string;
  /** How many rows the last page-one answer covered, so a top-up knows what sits under them. */
  head: number;
}

export interface ThreadState {
  rows: ChatMsg[];
  paging: Paging;
}

export interface ChatSnapshot {
  /** One cache for both screens, so a bubble that lands here moves the row there. */
  persons: Record<string, ChatPerson>;
  threads: Record<string, ThreadState>;
  inbox: { rows: InboxRow[]; paging: Paging };
  /** Whose threads this cache holds; a seat change empties every list under it. */
  owner: string;
  unread: number;
  /** The bell's number, from the same door as `unread`; the chrome paints both. */
  notices: number;
  /** Null until /api/meta/ answers, then whatever the admin's switch says. */
  messagesOff: boolean | null;
  toast: { text: string; id: number } | null;
}

const idle = (): Paging => ({
  cursor: null, hasMore: false, loaded: false, loading: false, error: '', head: 0,
});

const emptyThread = (): ThreadState => ({ rows: [], paging: idle() });

let snapshot: ChatSnapshot = {
  persons: {},
  threads: {},
  inbox: { rows: [], paging: idle() },
  owner: '',
  unread: 0,
  notices: 0,
  messagesOff: null,
  toast: null,
};

const listeners = new Set<() => void>();

function emit(next: Partial<ChatSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const fn of listeners) fn();
}

export function useChatStore(): ChatSnapshot {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    () => snapshot,
    () => snapshot,
  );
}

export function personOf(id: string): ChatPerson | undefined {
  return snapshot.persons[id];
}

export function threadOf(id: string): ThreadState {
  return snapshot.threads[id] || emptyThread();
}

function setThread(otherId: string, next: Partial<ThreadState>): void {
  emit({ threads: { ...snapshot.threads, [otherId]: { ...threadOf(otherId), ...next } } });
}

function setInbox(next: Partial<ChatSnapshot['inbox']>): void {
  emit({ inbox: { ...snapshot.inbox, ...next } });
}

/** Only a definite answer replaces a name the thread already carries. */
function rememberAll(people: (ChatPerson | null | undefined)[]): void {
  const persons = { ...snapshot.persons };
  let changed = false;
  for (const person of people) {
    if (!person) continue;
    persons[person.id] = mergePerson(persons[person.id], person);
    changed = true;
  }
  if (changed) emit({ persons });
}

export function showToast(text: string): void {
  emit({ toast: { text, id: Date.now() } });
}

export function clearToast(id?: number): void {
  if (snapshot.toast && (id === undefined || snapshot.toast.id === id)) emit({ toast: null });
}

/** A fresh seat is a fresh cache: another member's threads are not this one's. */
export function startChat(meId: string): void {
  if (snapshot.owner === meId) return;
  badgeSeen = false;
  emit({
    persons: {},
    threads: {},
    inbox: { rows: [], paging: idle() },
    owner: meId,
    unread: 0,
    notices: 0,
    toast: null,
  });
}

const errText = (err: unknown, fallback: string): string =>
  (err instanceof ApiError && err.detail) || fallback;

/**
 * The reaction writes this seat made, and when. A page of the thread is read on its own
 * clock, so an answer that began before the tap can land after it and hand back the row
 * without the face on it: the chip lifts off a moment after it was put down, which is what
 * reads as a reaction that never arrived. The seat's own write is held over the page until
 * the server says the same thing.
 */
const written = new Map<string, number>();
const WRITE_HOLD_MS = 8000;

function holdWrite(id: string): void {
  if (!id) return;
  written.set(id, Date.now());
  if (written.size < 60) return;
  const cut = Date.now() - WRITE_HOLD_MS;
  written.forEach((at, key) => { if (at < cut) written.delete(key); });
}

/** Two tallies saying the same thing, which is what spends a hold. */
function sameKinds(
  a: Partial<Record<ReactionKind, number>> | undefined,
  b: Partial<Record<ReactionKind, number>> | undefined,
): boolean {
  const left = a || {};
  const right = b || {};
  const keys = Object.keys(left).concat(Object.keys(right));
  return keys.every(k => {
    const kind = k as ReactionKind;
    return Number(left[kind] || 0) === Number(right[kind] || 0);
  });
}

/**
 * The bubbles this seat wrote that the server has not answered for yet. A page of the
 * thread is read on its own clock, and a page fetched after the send carries the server's
 * own row while the draft of it is still on screen: left unmatched, the two stand side by
 * side, which is what reads as a message sent twice. The draft gives its place to the row
 * that says the same words to the same person.
 */
const drafts = new Map<string, { otherId: string; text: string; ts: number }>();
const DRAFT_MATCH_MS = 90000;

function pruneDrafts(): void {
  const cut = Date.now() - DRAFT_MATCH_MS;
  drafts.forEach((d, id) => {
    if (d.ts >= cut) return;
    drafts.delete(id);
    // A draft nobody ever answered is not allowed to haunt the thread for the rest of
    // the visit: it leaves with the window that was holding it open.
    const rows = threadOf(d.otherId).rows;
    if (rows.some(m => m.id === id)) setThread(d.otherId, { rows: rows.filter(m => m.id !== id) });
  });
}

/** The draft, if any, that this row from this seat is the answer to. */
function draftFor(row: ChatMsg): string | null {
  const meId = snapshot.owner;
  if (!meId || row.from !== meId || drafts.has(row.id)) return null;
  const near: { id: string; gap: number }[] = [];
  drafts.forEach((d, id) => {
    if (d.otherId !== row.to || d.text !== row.text) return;
    near.push({ id, gap: Math.abs(d.ts - row.ts) });
  });
  if (!near.length) return null;
  near.sort((a, b) => a.gap - b.gap);
  return near[0].gap < DRAFT_MATCH_MS ? near[0].id : null;
}

/** A row lands where its moment belongs, and a repeat of the same id is rewritten. */
function placeRow(rows: ChatMsg[], row: ChatMsg): ChatMsg[] {
  const at = rows.findIndex(m => m.id === row.id);
  if (at >= 0) {
    const was = rows[at];
    const next = rows.slice();
    const held = written.get(row.id);
    if (held && Date.now() - held < WRITE_HOLD_MS) {
      if (row.mine === was.mine && sameKinds(row.reactions, was.reactions)) written.delete(row.id);
      next[at] = { ...row, mine: was.mine, reactions: was.reactions };
      return next;
    }
    next[at] = row;
    return next;
  }
  // A page that carries the answer to a bubble still standing takes that bubble's place
  // rather than landing beside it.
  const draft = draftFor(row);
  if (draft) {
    const seat = rows.findIndex(m => m.id === draft);
    drafts.delete(draft);
    if (seat >= 0) {
      const next = rows.slice();
      next[seat] = row;
      return next;
    }
  }
  if (!rows.length || row.ts >= rows[rows.length - 1].ts) return [...rows, row];
  return [...rows, row].sort((a, b) => a.ts - b.ts);
}

/**
 * A thread the column never pulled still needs a row, and a thread deleted from the
 * inbox comes back the moment a message crosses. Only a loaded list is allowed to move.
 * The row that just spoke takes the head, the way the site re-sorts its column on every
 * render rather than leaving a fresh bubble buried under yesterday.
 */
function pushInbox(otherId: string): void {
  const { rows, paging } = snapshot.inbox;
  if (!paging.loaded) return;
  const thread = threadOf(otherId).rows;
  const tail = thread[thread.length - 1];
  const hit = rows.find(row => row.person.id === otherId && !row.suggested);
  // Opening a thread nobody has written in yet is not a conversation: the site's band
  // keeps that person until a message actually crosses.
  if (!hit && !tail) return;
  const person = snapshot.persons[otherId];
  if (!person) return;
  const threads = rows.filter(row => !row.suggested);
  const row = hit
    ? { ...hit, person, last: tail || hit.last }
    : { person, last: tail || null, unread: 0 };
  const rest = hit ? threads.filter(r => r.person.id !== otherId) : threads;
  setInbox({
    // A thread the reader deleted from the list is not a suggestion waiting to be read
    // again, so the band loses its row along with them.
    rows: [...orderThreads([row, ...rest]), ...rows.filter(r => r.suggested && r.person.id !== otherId)],
  });
}

/** Threads by activity at the head; a row whose message has not landed yet leads. */
function orderThreads(rows: InboxRow[]): InboxRow[] {
  const place = new Map(rows.map((row, i) => [row.person.id, i]));
  return rows.slice().sort((a, b) => {
    if (!!a.last !== !!b.last) return a.last ? 1 : -1;
    return (b.last?.ts ?? 0) - (a.last?.ts ?? 0)
      || (place.get(a.person.id) ?? 0) - (place.get(b.person.id) ?? 0);
  });
}

/**
 * The band the server picks: people this reader follows and has never written to,
 * with blocks and deleted threads already taken out. The site leads it with the
 * newest follow; the inbox door does not say when a follow happened, so it is
 * alphabetical here instead of shuffled.
 */
function bandRows(band: ChatPerson[]): InboxRow[] {
  return band.slice().sort((a, b) => a.name.localeCompare(b.name)).slice(0, BAND_ROWS)
    .map(person => ({ person, last: null, unread: 0, suggested: true }));
}

/** Page one replaces the window the reader was looking at; the band rides below it. */
function foldInbox(prev: InboxRow[], page: { person: ChatPerson; last: ChatMsg | null }[]): InboxRow[] {
  const byId = new Map(prev.filter(row => !row.suggested).map(row => [row.person.id, row]));
  for (const row of page) {
    const known = byId.get(row.person.id);
    // A locally newer last message survives a page that has not caught up with it.
    const last = known?.last && (!row.last || known.last.ts >= row.last.ts) ? known.last : row.last;
    byId.set(row.person.id, {
      person: mergePerson(known?.person, row.person),
      last,
      unread: Number(last?.unread) || 0,
    });
  }
  return [...byId.values()];
}

export async function loadInbox(meId: string, opts?: { refresh?: boolean }): Promise<void> {
  if (!meId) return;
  const paging = snapshot.inbox.paging;
  if (paging.loading) return;
  if (paging.loaded && !opts?.refresh) return;
  setInbox({ paging: { ...paging, loading: true, error: '' } });
  try {
    const page = await chat.inbox(meId);
    rememberAll(page.rows.map(row => row.person).concat(page.band));
    // A refresh reads the server's own window, so a thread deleted on this device
    // stays gone: the server left it out, and a merge would have put it back. What
    // the reader had paged past underneath that window is kept, as the site's quiet
    // top-up keeps it — dropping it is what throws a phone list back to its head.
    const held = opts?.refresh
      ? snapshot.inbox.rows.slice(paging.head).filter(row => (
        !row.suggested && !page.rows.some(p => p.person.id === row.person.id)
      ))
      : [];
    const merged = [...foldInbox(opts?.refresh ? [] : snapshot.inbox.rows, page.rows), ...held];
    const threads = orderThreads(merged);
    const talked = new Set(threads.map(row => row.person.id));
    setInbox({
      rows: [...threads, ...bandRows(page.band).filter(row => !talked.has(row.person.id))],
      paging: {
        cursor: page.next, hasMore: page.hasMore, loaded: true, loading: false, error: '',
        head: page.rows.length,
      },
    });
  } catch (err) {
    setInbox({
      paging: { ...snapshot.inbox.paging, loading: false, error: errText(err, 'Could not load this list.') },
    });
  }
}

export async function loadInboxMore(meId: string): Promise<void> {
  const { rows, paging } = snapshot.inbox;
  if (paging.loading || !paging.hasMore || !paging.cursor) return;
  setInbox({ paging: { ...paging, loading: true } });
  try {
    const page = await chat.inbox(meId, paging.cursor);
    rememberAll(page.rows.map(row => row.person));
    const merged = foldInbox(rows, page.rows);
    setInbox({
      // Older threads join the foot; the band keeps its place under them.
      rows: [...merged.sort((a, b) => (b.last?.ts ?? 1) - (a.last?.ts ?? 1)), ...rows.filter(row => row.suggested)],
      paging: { ...paging, cursor: page.next, hasMore: page.hasMore, loaded: true, loading: false, error: '' },
    });
  } catch (err) {
    setInbox({ paging: { ...paging, loading: false, error: errText(err, 'Could not load this list.') } });
  }
}

/** Whichever transport carried it, a row lands the same way and reads itself open. */
export function ingest(meId: string, otherId: string, row: unknown): void {
  rememberAll([mapPerson((row as Record<string, unknown> | null)?.sender as unknown)]);
  const mapped = mapMessage(row, meId, otherId);
  if (!mapped.id) return;
  if (mapped.from !== meId) mapped.read = true;
  setThread(otherId, { rows: placeRow(threadOf(otherId).rows, mapped) });
  pushInbox(otherId);
}

export async function loadThread(
  meId: string, other: ChatPerson, opts?: { refresh?: boolean },
): Promise<void> {
  if (!meId || !other.username) return;
  const state = threadOf(other.id);
  if (state.paging.loading) return;
  if (state.paging.loaded && !opts?.refresh) return;
  setThread(other.id, { paging: { ...state.paging, loading: true, error: '' } });
  try {
    const page = await chat.thread(other.username, meId, other.id);
    rememberAll([other]);
    // The page is folded into whatever the thread holds now, not into the rows read
    // before it was asked for: a line the reader sent while the page was on the wire
    // would otherwise come back beside its own draft, and the thread would show the
    // same sentence twice until the phone was reloaded.
    const merged = page.rows.reduce((rows, row) => placeRow(rows, row), threadOf(other.id).rows);
    setThread(other.id, {
      rows: merged.sort((a, b) => a.ts - b.ts),
      paging: {
        ...state.paging, cursor: page.next, hasMore: page.hasMore, loaded: true, loading: false, error: '',
      },
    });
    pushInbox(other.id);
    void pullBadge();
  } catch (err) {
    setThread(other.id, {
      paging: { ...threadOf(other.id).paging, loading: false, error: errText(err, 'Could not load this list.') },
    });
  }
}

/** Older history is a page, not a rewind: the cursor from page one is the only door. */
export async function loadOlder(meId: string, other: ChatPerson): Promise<void> {
  const state = threadOf(other.id);
  if (state.paging.loading || !state.paging.hasMore || !state.paging.cursor) return;
  setThread(other.id, { paging: { ...state.paging, loading: true, error: '' } });
  try {
    const page = await chat.thread(other.username, meId, other.id, state.paging.cursor);
    // Older history joins the rows the thread holds now, so a line sent while this page
    // was on the wire is not dropped along with the snapshot taken before it.
    const below = threadOf(other.id).rows.filter(m => !page.rows.some(p => p.id === m.id));
    setThread(other.id, {
      rows: [...page.rows, ...below].sort((a, b) => a.ts - b.ts),
      paging: { ...state.paging, cursor: page.next, hasMore: page.hasMore, loading: false, error: '' },
    });
  } catch (err) {
    setThread(other.id, {
      paging: { ...state.paging, loading: false, error: errText(err, 'Could not load this list.') },
    });
  }
}

/** A receipt only walks forward; a late frame must not dim a tick already earned. */
export function applyReceipt(otherId: string, state: Receipt): void {
  const meId = snapshot.owner;
  if (!meId) return;
  const rank: Record<Receipt, number> = { sent: 0, delivered: 1, read: 2 };
  setThread(otherId, {
    rows: threadOf(otherId).rows.map(m => {
      if (m.from !== meId || m.to !== otherId) return m;
      const now = rank[m.status || (m.read ? 'read' : 'sent')];
      if (rank[state] <= now) return m;
      return { ...m, status: state, read: state === 'read' ? true : m.read };
    }),
  });
}

/**
 * Optimistic send: the bubble is on screen the moment the tick is pressed, and the
 * quote is drawn from the row this composer answers rather than waiting for the reply.
 */
export async function sendText(
  meId: string,
  other: ChatPerson,
  text: string,
  opts?: { promo?: string; replyTo?: ChatMsg | null },
): Promise<boolean> {
  const body = text.trim();
  if (!meId || !body) return false;
  const quoted = opts?.replyTo;
  const card = quoted
    ? {
      id: quoted.id,
      from: quoted.from,
      name: snapshot.persons[quoted.from]?.name || quoted.from,
      text: quoted.text,
      deleted: !!quoted.deleted,
    }
    : null;
  const temp = uid();
  const ts = Date.now();
  pruneDrafts();
  drafts.set(temp, { otherId: other.id, text: body, ts });
  rememberAll([other]);
  setThread(other.id, {
    rows: placeRow(threadOf(other.id).rows, {
      id: temp, from: meId, to: other.id, text: body, ts, read: false,
      status: 'sent', reply: card,
    }),
  });
  pushInbox(other.id);
  try {
    const row = await chat.send(other.username, body, opts?.promo, quoted?.id);
    const real = mapMessage(row, meId, other.id);
    if (!real.reply) real.reply = card;
    drafts.delete(temp);
    const prev = threadOf(other.id).rows;
    // A live wire can beat this response to the same row. Whichever lands second
    // must not leave the bubble on screen twice under two ids.
    setThread(other.id, {
      rows: prev.some(m => m.id === real.id)
        ? prev.filter(m => m.id !== temp)
        : prev.map(m => (m.id === temp ? real : m)),
    });
    pushInbox(other.id);
    return true;
  } catch (err) {
    // A refusal takes the bubble back, the way the site does. A silence takes nothing
    // back: the sentence may well be on the server, and a reader told to send again a
    // bubble that already went is how one line becomes two. The draft stays matched for
    // its window, so the page that carries the server's row takes this bubble's place.
    if (err instanceof ApiError && err.status === 0) {
      showToast(errText(err, 'Message not sent.'));
      return true;
    }
    drafts.delete(temp);
    setThread(other.id, { rows: threadOf(other.id).rows.filter(m => m.id !== temp) });
    showToast(errText(err, 'Message not sent.'));
    return false;
  }
}

export async function editText(
  meId: string, otherId: string, id: string, text: string,
): Promise<boolean> {
  const body = text.trim();
  const before = threadOf(otherId).rows.find(m => m.id === id);
  if (!body || !before) return false;
  setThread(otherId, {
    rows: threadOf(otherId).rows.map(m => (m.id === id ? { ...m, text: body, edited: Date.now() } : m)),
  });
  try {
    const real = await chat.edit(id, body, meId, otherId);
    setThread(otherId, { rows: threadOf(otherId).rows.map(m => (m.id === id ? real : m)) });
    pushInbox(otherId);
    return true;
  } catch (err) {
    setThread(otherId, { rows: threadOf(otherId).rows.map(m => (m.id === id ? before : m)) });
    showToast(errText(err, 'The message could not be edited.'));
    return false;
  }
}

/** Retract: the row stays and its words go, so nobody reads a gap they cannot explain. */
export async function retractText(otherId: string, id: string): Promise<boolean> {
  const before = threadOf(otherId).rows.find(m => m.id === id);
  if (!before) return false;
  setThread(otherId, {
    rows: threadOf(otherId).rows.map(m => (m.id === id ? { ...m, text: '', deleted: true } : m)),
  });
  try {
    await chat.retract(id);
    pushInbox(otherId);
    return true;
  } catch (err) {
    setThread(otherId, { rows: threadOf(otherId).rows.map(m => (m.id === id ? before : m)) });
    showToast(errText(err, 'The message could not be deleted.'));
    return false;
  }
}

/**
 * A frame off the wire carries the row's whole mix rather than one vote, so it is
 * written rather than merged: a face somebody else lifted off has to disappear, and
 * the same frame read twice must not count the emoji twice. The seat's own chip stays
 * where the reader left it, since the server sends no `my_reaction` on a pushed frame.
 */
export function applyReaction(otherId: string, id: string, kinds: Record<string, unknown>): void {
  const rows = threadOf(otherId).rows;
  if (!rows.some(m => m.id === id)) return;
  const mix: Partial<Record<ReactionKind, number>> = {};
  for (const [kind, value] of Object.entries(kinds || {})) {
    const n = Number(value) || 0;
    if (n > 0) mix[kind as ReactionKind] = n;
  }
  // The wire carries the server's own tally, which is the answer a held write was waiting
  // for: from here the page and the pair agree, so the hold has nothing left to protect.
  written.delete(id);
  setThread(otherId, { rows: rows.map(m => (m.id === id ? { ...m, reactions: mix } : m)) });
}

/**
 * Optimistic reaction: the chip lands under the bubble the moment the face is tapped,
 * and the same face tapped again lifts it off. Only this seat's own answer moves; the
 * other half of the pair hears about it over their own wire.
 */
export async function reactMessage(otherId: string, id: string, kind: ReactionKind): Promise<boolean> {
  const rows = threadOf(otherId).rows;
  const before = rows.find(m => m.id === id);
  if (!before) return false;
  const off = before.mine === kind;
  const nextKind = off ? undefined : kind;
  setThread(otherId, {
    rows: rows.map(m => (m.id === id
      ? { ...m, mine: nextKind, reactions: shiftKinds(m.reactions, m.mine, nextKind) }
      : m)),
  });
  // The chip is on the bubble now, and a page still in flight must not take it off.
  holdWrite(id);
  try {
    if (off) await chat.unreact(id);
    else await chat.react(id, kind);
    return true;
  } catch (err) {
    written.delete(id);
    setThread(otherId, { rows: threadOf(otherId).rows.map(m => (m.id === id ? before : m)) });
    showToast(errText(err, 'Could not react to that.'));
    return false;
  }
}

/**
 * Opening a thread is the read receipt, and the server decides how far it reaches.
 * Receipts are cosmetic: a failed mark still reads locally and never interrupts.
 */
export async function markThreadRead(
  meId: string, other: ChatPerson, force = false,
): Promise<void> {
  if (!meId || !other.username) return;
  const rows = threadOf(other.id).rows;
  const unread = rows.filter(m => m.from === other.id && m.to === meId && !m.read);
  if (!force && !unread.length && !snapshot.unread) return;
  setThread(other.id, {
    rows: rows.map(m => (m.from === other.id && m.to === meId && !m.read ? { ...m, read: true } : m)),
  });
  emit({ unread: Math.max(0, snapshot.unread - unread.length) });
  try {
    await chat.markRead(other.username);
    // The dot rides on the inbox row, so the row is re-read in place.
    void loadInbox(meId, { refresh: true });
  } catch { /* the dot is a beat behind, that is all */ }
  void pullBadge();
}

/** Deleting a conversation is my side only: the row leaves, the other half keeps it. */
export async function hideConversation(meId: string, other: ChatPerson): Promise<boolean> {
  if (!meId || !other.username) return false;
  const before = { ...threadOf(other.id) };
  const unreads = before.rows.filter(m => m.from === other.id && m.to === meId && !m.read).length;
  setThread(other.id, { rows: [], paging: idle() });
  setInbox({ rows: snapshot.inbox.rows.filter(row => row.person.id !== other.id) });
  emit({ unread: Math.max(0, snapshot.unread - unreads) });
  try {
    await chat.hide(other.username);
    void pullBadge();
    return true;
  } catch (err) {
    setThread(other.id, before);
    showToast(errText(err, 'Could not delete the conversation.'));
    void loadInbox(meId, { refresh: true });
    void pullBadge();
    return false;
  }
}

/**
 * The badge is the inbox's own count; a number that grew means rows no list has seen.
 * "Grew" is measured against the last answer, not against a number above zero: a seat
 * that starts quiet and is written to for the first time is exactly the message a
 * reader is waiting for, and that was the one the column never learned about.
 */
let badgeSeen = false;

export async function pullBadge(): Promise<void> {
  if (!snapshot.owner) return;
  const before = snapshot.unread;
  try {
    const next = await chat.badge();
    emit({ unread: next.messages, notices: next.notifications });
    if (badgeSeen && next.messages > before) void loadInbox(snapshot.owner, { refresh: true });
    badgeSeen = true;
  } catch { /* a badge a beat behind is not worth interrupting anyone for */ }
}

const BADGE_BEAT = 15000;

/**
 * The one heartbeat the badges run on. Every screen wears the chrome, so the beat
 * belongs to the chrome rather than to the two pages that used to keep their own.
 */
// The badge poll runs on a single interval no matter how many components call this.
// TopBar and BottomNav both ask, and two intervals at 15s each was polling the door
// every 7.5s, which is what the reader felt as a regular background hitch.
let beatId: ReturnType<typeof setInterval> | null = null;
let beatRefs = 0;

export function useBadgeBeat(): void {
  const owner = useChatStore().owner;
  useEffect(() => {
    if (!owner) return undefined;
    beatRefs++;
    if (!beatId) {
      beatId = setInterval(() => void pullBadge(), BADGE_BEAT);
    }
    return () => {
      beatRefs--;
      if (beatRefs <= 0) {
        beatRefs = 0;
        if (beatId) { clearInterval(beatId); beatId = null; }
      }
    };
  }, [owner]);
}

/** A closed door answers before anything is read or written, so the composer says why. */
export async function loadFeatureLock(): Promise<void> {
  try {
    emit({ messagesOff: await chat.messagesOff() });
  } catch {
    emit({ messagesOff: false });
  }
}

/** A handle the inbox never carried: the thread's door still needs the person behind it. */
export async function findPerson(username: string): Promise<ChatPerson | null> {
  const cached = Object.values(snapshot.persons).find(p => p.username === username);
  if (cached) return cached;
  try {
    const person = await chat.person(username);
    if (!person) return null;
    rememberAll([person]);
    return snapshot.persons[person.id];
  } catch {
    return null;
  }
}

/** The picker's own door: the site filters a cache it already holds, the app does not. */
export async function searchPeople(q: string): Promise<ChatPerson[]> {
  try {
    const people = await chat.people(q);
    rememberAll(people);
    return people;
  } catch {
    return [];
  }
}
