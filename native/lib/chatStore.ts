import { useEffect, useSyncExternalStore } from 'react';
import { ApiError } from './api';
import {
  BAND_ROWS, chat, mapMessage, mapPerson, mergePerson, roomKey, shiftKinds, uid,
  type ChatGroup, type ChatMsg, type ChatPerson, type InboxCard, type Receipt,
} from './chat';
import type { ReactionKind } from './feed';

/**
 * One column, two kinds of row. A pair is filed under the member on the far side; a room
 * is filed under `g<pk>`, the same spelling the server's inbox page answers with, so a
 * room is never mistaken for the member who happens to share its number. Every list below
 * moves by that key rather than by a person id, which is what lets one set of drawers hold
 * both halves of the inbox.
 */
export interface InboxRow {
  key: string;
  person: ChatPerson | null;
  group: ChatGroup | null;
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
  /** Rooms by their row key, so a card from the inbox and a card from the info page agree. */
  groups: Record<string, ChatGroup>;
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
  groups: {},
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

/** A room by its number, whichever door last spoke about it. */
export function groupOf(id: string | number): ChatGroup | undefined {
  return snapshot.groups[roomKey(String(id))];
}

export function threadOf(key: string): ThreadState {
  return snapshot.threads[key] || emptyThread();
}

function setThread(key: string, next: Partial<ThreadState>): void {
  emit({ threads: { ...snapshot.threads, [key]: { ...threadOf(key), ...next } } });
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

/**
 * A room card lands over the one the cache holds. A door that answers with the head
 * rather than the whole card (the hand-over does) says nothing about faces or tally, so
 * whatever was already known about the crowd is kept rather than blanked.
 */
function rememberGroup(group: ChatGroup | null | undefined): void {
  if (!group) return;
  const key = roomKey(group.id);
  const was = snapshot.groups[key];
  const next: ChatGroup = {
    ...group,
    faces: group.faces?.length ? group.faces : (was?.faces || []),
    members: group.members?.length ? group.members : (was?.members || []),
    count: group.count || was?.count || (group.members?.length || was?.count || 0),
    adminCard: group.adminCard || was?.adminCard || null,
  };
  emit({ groups: { ...snapshot.groups, [key]: next } });
  rememberAll([...next.members, ...next.faces, next.adminCard]);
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
  roomsSeen = -1;
  emit({
    persons: {},
    groups: {},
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
 * that says the same words in the same place.
 */
const drafts = new Map<string, { key: string; text: string; ts: number }>();
const DRAFT_MATCH_MS = 90000;

/** Which drawer a row belongs in: the room it was said in, or the person it was said to. */
const threadKey = (row: ChatMsg): string => (row.room ? roomKey(row.room) : row.to);

function pruneDrafts(): void {
  const cut = Date.now() - DRAFT_MATCH_MS;
  drafts.forEach((d, id) => {
    if (d.ts >= cut) return;
    drafts.delete(id);
    // A draft nobody ever answered is not allowed to haunt the thread for the rest of
    // the visit: it leaves with the window that was holding it open.
    const rows = threadOf(d.key).rows;
    if (rows.some(m => m.id === id)) setThread(d.key, { rows: rows.filter(m => m.id !== id) });
  });
}

/** The draft, if any, that this row from this seat is the answer to. */
function draftFor(row: ChatMsg): string | null {
  const meId = snapshot.owner;
  if (!meId || row.from !== meId || drafts.has(row.id)) return null;
  const key = threadKey(row);
  const near: { id: string; gap: number }[] = [];
  drafts.forEach((d, id) => {
    if (d.key !== key || d.text !== row.text) return;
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
function pushInbox(key: string): void {
  const { rows, paging } = snapshot.inbox;
  if (!paging.loaded) return;
  const thread = threadOf(key).rows;
  const tail = thread[thread.length - 1];
  const hit = rows.find(row => row.key === key && !row.suggested);
  // Opening a thread nobody has written in yet is not a conversation: the site's band
  // keeps that person until a message actually crosses.
  if (!hit && !tail) return;
  const group = snapshot.groups[key] || null;
  const person = group ? null : (snapshot.persons[key] || hit?.person || null);
  if (!group && !person) return;
  const threads = rows.filter(row => !row.suggested);
  const row: InboxRow = hit
    ? { ...hit, person: person || hit.person, group: group || hit.group, last: tail || hit.last }
    : { key, person, group, last: tail || null, unread: Number(tail?.unread) || 0 };
  const rest = hit ? threads.filter(r => r.key !== key) : threads;
  setInbox({
    // A thread the reader deleted from the list is not a suggestion waiting to be read
    // again, so the band loses its row along with them.
    rows: [...orderThreads([row, ...rest]), ...rows.filter(r => r.suggested && r.key !== key)],
  });
}

/**
 * A row the create door handed back, parked at the head of the column. The room exists
 * from the moment it is opened, and a list that only learned about it on the next beat
 * is a list that showed the reader nothing for a second after they made it.
 */
function pushCard(card: InboxCard | null): void {
  if (!card) return;
  const { rows, paging } = snapshot.inbox;
  if (!paging.loaded) return;
  rememberGroup(card.group);
  rememberAll([card.person]);
  const next: InboxRow = {
    key: card.key,
    person: card.person,
    group: card.group,
    last: card.last,
    unread: Number(card.last?.unread) || 0,
  };
  setInbox({
    rows: [
      ...orderThreads([next, ...rows.filter(r => r.key !== card.key && !r.suggested)]),
      ...rows.filter(r => r.suggested && r.key !== card.key),
    ],
  });
}

/** Threads by activity at the head; a row whose message has not landed yet leads. */
function orderThreads(rows: InboxRow[]): InboxRow[] {
  const place = new Map(rows.map((row, i) => [row.key, i]));
  return rows.slice().sort((a, b) => {
    if (!!a.last !== !!b.last) return a.last ? 1 : -1;
    return (b.last?.ts ?? 0) - (a.last?.ts ?? 0)
      || (place.get(a.key) ?? 0) - (place.get(b.key) ?? 0);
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
    .map(person => ({ key: person.id, person, group: null, last: null, unread: 0, suggested: true }));
}

/** Page one replaces the window the reader was looking at; the band rides below it. */
function foldInbox(prev: InboxRow[], page: InboxCard[]): InboxRow[] {
  const byKey = new Map(prev.filter(row => !row.suggested).map(row => [row.key, row]));
  for (const card of page) {
    const known = byKey.get(card.key);
    // A locally newer last message survives a page that has not caught up with it.
    const last = known?.last && (!card.last || known.last.ts >= card.last.ts) ? known.last : card.last;
    byKey.set(card.key, {
      key: card.key,
      person: card.person ? mergePerson(known?.person || undefined, card.person) : (known?.person || null),
      group: card.group || known?.group || null,
      last,
      unread: Number(last?.unread) || 0,
    });
  }
  return [...byKey.values()];
}

/** A refresh asked for while a read is running, kept so the answer is not swallowed. */
let inboxAgain = false;

export async function loadInbox(meId: string, opts?: { refresh?: boolean }): Promise<void> {
  if (!meId) return;
  const paging = snapshot.inbox.paging;
  if (paging.loading) {
    // The bell that lands during a pull is the next thing this column has to answer,
    // not a question to throw away: dropping it left the head of the list sitting on
    // yesterday until the badge's next beat came round.
    if (opts?.refresh) inboxAgain = true;
    return;
  }
  if (paging.loaded && !opts?.refresh) return;
  setInbox({ paging: { ...paging, loading: true, error: '' } });
  try {
    const page = await chat.inbox(meId);
    for (const card of page.rows) rememberGroup(card.group);
    rememberAll(page.rows.map(card => card.person).concat(page.band));
    // A refresh reads the server's own window, so a thread deleted on this device
    // stays gone: the server left it out, and a merge would have put it back. What
    // the reader had paged past underneath that window is kept, as the site's quiet
    // top-up keeps it — dropping it is what throws a phone list back to its head.
    const held = opts?.refresh
      ? snapshot.inbox.rows.slice(paging.head).filter(row => (
        !row.suggested && !page.rows.some(p => p.key === row.key)
      ))
      : [];
    const merged = [...foldInbox(opts?.refresh ? [] : snapshot.inbox.rows, page.rows), ...held];
    const threads = orderThreads(merged);
    const talked = new Set(threads.map(row => row.key));
    setInbox({
      rows: [...threads, ...bandRows(page.band).filter(row => !talked.has(row.key))],
      paging: {
        cursor: page.next, hasMore: page.hasMore, loaded: true, loading: false, error: '',
        head: page.rows.length,
      },
    });
  } catch (err) {
    setInbox({
      paging: { ...snapshot.inbox.paging, loading: false, error: errText(err, 'Could not load this list.') },
    });
  } finally {
    if (inboxAgain) {
      inboxAgain = false;
      void loadInbox(meId, { refresh: true });
    }
  }
}

export async function loadInboxMore(meId: string): Promise<void> {
  const { rows, paging } = snapshot.inbox;
  if (paging.loading || !paging.hasMore || !paging.cursor) return;
  setInbox({ paging: { ...paging, loading: true } });
  try {
    const page = await chat.inbox(meId, paging.cursor);
    for (const card of page.rows) rememberGroup(card.group);
    rememberAll(page.rows.map(card => card.person));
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

/**
 * A word said in a room. The same fold as a pair's row, in the room's own drawer, and
 * read on arrival because the reader is standing in front of it.
 */
export function ingestRoom(meId: string, roomId: string, row: unknown): void {
  const key = roomKey(roomId);
  const sender = mapPerson((row as Record<string, unknown> | null)?.sender as unknown);
  rememberAll(sender ? [sender] : []);
  const mapped = mapMessage(row, meId, '', roomId);
  if (!mapped.id) return;
  if (mapped.from !== meId) mapped.read = true;
  setThread(key, { rows: placeRow(threadOf(key).rows, mapped) });
  pushInbox(key);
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

/**
 * A room's page one, and the room itself with it. The thread answers with the card, so
 * opening a room from a bell needs no second door before it can say what it is called.
 */
export async function loadGroupThread(
  meId: string, roomId: string, opts?: { refresh?: boolean },
): Promise<void> {
  if (!meId || !roomId) return;
  const key = roomKey(roomId);
  const state = threadOf(key);
  if (state.paging.loading) return;
  if (state.paging.loaded && !opts?.refresh) return;
  setThread(key, { paging: { ...state.paging, loading: true, error: '' } });
  try {
    const page = await chat.groupThread(roomId, meId);
    rememberGroup(page.group);
    const merged = page.rows.reduce((rows, row) => placeRow(rows, row), threadOf(key).rows);
    setThread(key, {
      rows: merged.sort((a, b) => a.ts - b.ts),
      paging: {
        ...state.paging, cursor: page.next, hasMore: page.hasMore, loaded: true, loading: false, error: '',
      },
    });
    pushInbox(key);
    void pullBadge();
  } catch (err) {
    setThread(key, {
      paging: { ...threadOf(key).paging, loading: false, error: errText(err, 'Could not load this list.') },
    });
  }
}

/** The room's own page: every face inside, and who holds the door. */
export async function readGroup(meId: string, roomId: string): Promise<ChatGroup | null> {
  if (!meId || !roomId) return groupOf(roomId) || null;
  try {
    const page = await chat.groupInfo(roomId);
    rememberGroup(page.group);
    rememberAll(page.members);
    return snapshot.groups[roomKey(roomId)] || page.group;
  } catch {
    return groupOf(roomId) || null;
  }
}

/** The room's older history, on the room's own cursor. */
export async function loadGroupOlder(meId: string, roomId: string): Promise<void> {
  const key = roomKey(roomId);
  const state = threadOf(key);
  if (state.paging.loading || !state.paging.hasMore || !state.paging.cursor) return;
  setThread(key, { paging: { ...state.paging, loading: true, error: '' } });
  try {
    const page = await chat.groupThread(roomId, meId, state.paging.cursor);
    rememberGroup(page.group);
    const below = threadOf(key).rows.filter(m => !page.rows.some(p => p.id === m.id));
    setThread(key, {
      rows: [...page.rows, ...below].sort((a, b) => a.ts - b.ts),
      paging: { ...state.paging, cursor: page.next, hasMore: page.hasMore, loading: false, error: '' },
    });
  } catch (err) {
    setThread(key, {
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
  drafts.set(temp, { key: other.id, text: body, ts });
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

/**
 * The same fold inside a room. The bubble carries the sender's own name from the first
 * frame, because a room draws the name above every word and a draft without one would
 * open with a bubble that has no body to it.
 */
export async function sendGroupMessage(
  meId: string, roomId: string, text: string,
  opts?: { replyTo?: ChatMsg | null; senderName?: string },
): Promise<boolean> {
  const body = text.trim();
  const key = roomKey(roomId);
  if (!meId || !body || !roomId) return false;
  const quoted = opts?.replyTo;
  const card = quoted
    ? {
      id: quoted.id,
      from: quoted.from,
      name: snapshot.persons[quoted.from]?.name || quoted.senderName || quoted.from,
      text: quoted.text,
      deleted: !!quoted.deleted,
    }
    : null;
  const temp = uid();
  const ts = Date.now();
  pruneDrafts();
  drafts.set(temp, { key, text: body, ts });
  setThread(key, {
    rows: placeRow(threadOf(key).rows, {
      id: temp, from: meId, to: '', room: roomId, senderName: opts?.senderName || '',
      text: body, ts, read: false, status: 'sent', reply: card,
    }),
  });
  pushInbox(key);
  try {
    const row = await chat.groupSend(roomId, body, quoted?.id);
    const real = mapMessage(row, meId, '', roomId);
    if (!real.reply) real.reply = card;
    if (!real.senderName) real.senderName = opts?.senderName || '';
    drafts.delete(temp);
    const prev = threadOf(key).rows;
    setThread(key, {
      rows: prev.some(m => m.id === real.id)
        ? prev.filter(m => m.id !== temp)
        : prev.map(m => (m.id === temp ? real : m)),
    });
    pushInbox(key);
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 0) {
      showToast(errText(err, 'Message not sent.'));
      return true;
    }
    drafts.delete(temp);
    setThread(key, { rows: threadOf(key).rows.filter(m => m.id !== temp) });
    showToast(errText(err, 'Message not sent.'));
    return false;
  }
}

export async function editText(
  meId: string, otherId: string, id: string, text: string, room?: string,
): Promise<boolean> {
  const body = text.trim();
  const before = threadOf(otherId).rows.find(m => m.id === id);
  if (!body || !before) return false;
  setThread(otherId, {
    rows: threadOf(otherId).rows.map(m => (m.id === id ? { ...m, text: body, edited: Date.now() } : m)),
  });
  try {
    const real = await chat.edit(id, body, meId, room ? '' : otherId, room);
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
 * rest of the room hears about it over their own wire.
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

/**
 * The room's own read mark. A room's rows carry no `to`, so the crowd is counted by the
 * room they were said in rather than by who they were said to.
 */
export async function markGroupRead(meId: string, roomId: string, force = false): Promise<void> {
  const key = roomKey(roomId);
  if (!meId || !roomId) return;
  const rows = threadOf(key).rows;
  const unread = rows.filter(m => m.room === roomId && m.from !== meId && !m.read);
  if (!force && !unread.length && !snapshot.unread) return;
  setThread(key, { rows: rows.map(m => (m.room === roomId && m.from !== meId && !m.read ? { ...m, read: true } : m)) });
  emit({ unread: Math.max(0, snapshot.unread - unread.length) });
  try {
    await chat.groupRead(roomId);
    void loadInbox(meId, { refresh: true });
  } catch { /* the dot is a beat behind, that is all */ }
  void pullBadge();
}

/**
 * Who of this room is at their screen.
 *
 * The header asks on a beat and a tap asks again, because the number it shows is a promise
 * about right now. A door that does not answer leaves the last reading standing: an absent
 * crowd is not the same fact as a request that failed, and saying so would be the one thing
 * a presence line must never do.
 */
export async function pullPresence(
  roomId: string,
): Promise<{ online: ChatPerson[]; total: number } | null> {
  if (!roomId) return null;
  try {
    const page = await chat.groupPresence(roomId);
    rememberAll(page.members);
    const group = snapshot.groups[roomKey(roomId)];
    if (group) rememberGroup({ ...group, online: page.online, count: page.count || group.count });
    return { online: page.members, total: page.count };
  } catch {
    return null;
  }
}

/**
 * Which of the crowd has passed one line, and which has not. The sheet is opened by the
 * sender's own tick, so the answer arrives on demand and is held by nobody after it.
 */
export async function readCrowd(
  roomId: string,
  messageId: string,
): Promise<{ read: ChatPerson[]; notRead: ChatPerson[] } | null> {
  if (!roomId || !messageId) return null;
  try {
    const page = await chat.groupReads(roomId, messageId);
    rememberAll([...page.read, ...page.notRead]);
    return { read: page.read, notRead: page.notRead };
  } catch {
    return null;
  }
}

/** Deleting a conversation is my side only: the row leaves, the other half keeps it. */
export async function hideConversation(meId: string, other: ChatPerson): Promise<boolean> {
  if (!meId || !other.username) return false;
  const before = { ...threadOf(other.id) };
  const unreads = before.rows.filter(m => m.from === other.id && m.to === meId && !m.read).length;
  setThread(other.id, { rows: [], paging: idle() });
  setInbox({ rows: snapshot.inbox.rows.filter(row => row.key !== other.id) });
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
 * A room is opened with its name, its crowd, and optionally the first sentence said in
 * it. The create door answers with the inbox row itself, so the column moves before the
 * list is re-read rather than a beat after it.
 */
export async function createGroup(
  meId: string, name: string, memberIds: string[], first?: string, avatarUrl?: string,
): Promise<ChatGroup | null> {
  const title = name.trim();
  if (!meId || !title || !memberIds.length) return null;
  try {
    const page = await chat.groupCreate(title, memberIds, first, avatarUrl);
    const group = page.group;
    if (!group) return null;
    rememberGroup(group);
    rememberAll([...group.members, ...group.faces]);
    if (page.card) {
      pushCard(page.card);
    } else {
      const key = roomKey(group.id);
      setInbox({
        rows: [...orderThreads([
          ...snapshot.inbox.rows.filter(r => r.key !== key && !r.suggested),
          { key, person: null, group: snapshot.groups[key] || group, last: null, unread: 0 },
        ]), ...snapshot.inbox.rows.filter(r => r.suggested)],
      });
    }
    // A first sentence belongs in the room's own drawer, so the thread opens with the
    // line the composer typed rather than waiting for the column to be read again.
    if (page.message) {
      const key = roomKey(group.id);
      const row = mapMessage(page.message, meId, '', group.id);
      if (row.id) setThread(key, { rows: placeRow(threadOf(key).rows, row) });
    }
    void pullBadge();
    return snapshot.groups[roomKey(group.id)] || group;
  } catch (err) {
    showToast(errText(err, 'The group could not be created.'));
    return null;
  }
}

/**
 * One door for the three writes the admin holds, because all three answer the same
 * shape and all three fail the same way: the crowd is re-read, and the room card is
 * moved to whatever the server says it is now.
 */
async function groupWrite(
  roomId: string,
  run: () => Promise<{ group: ChatGroup | null; members: ChatPerson[] }>,
): Promise<boolean> {
  try {
    const page = await run();
    rememberGroup(page.group);
    rememberAll(page.members);
    const group = snapshot.groups[roomKey(roomId)];
    if (group) rememberGroup({ ...group, members: page.members?.length ? page.members : group.members });
    return true;
  } catch (err) {
    showToast(errText(err, 'The group could not be changed.'));
    return false;
  }
}

export function groupAdd(meId: string, roomId: string, memberIds: string[]): Promise<boolean> {
  if (!meId || !roomId || !memberIds.length) return Promise.resolve(false);
  return groupWrite(roomId, () => chat.groupAdd(roomId, memberIds));
}

export function groupRemove(meId: string, roomId: string, memberId: string): Promise<boolean> {
  if (!meId || !roomId || !memberId) return Promise.resolve(false);
  return groupWrite(roomId, () => chat.groupRemove(roomId, memberId));
}

export function groupTransfer(meId: string, roomId: string, memberId: string): Promise<boolean> {
  if (!meId || !roomId || !memberId) return Promise.resolve(false);
  return groupWrite(roomId, () => chat.groupTransfer(roomId, memberId));
}

/**
 * Walking out. The row leaves the column and the drawer is emptied on the spot; a
 * refusal puts the room back and re-reads the list, which is the only way to know
 * whether the door was closed by somebody else a second earlier.
 */
export async function groupLeave(meId: string, roomId: string): Promise<boolean> {
  const key = roomKey(roomId);
  if (!meId || !roomId) return false;
  const before = { ...threadOf(key) };
  const row = snapshot.inbox.rows.find(r => r.key === key);
  const unreads = before.rows.filter(m => m.room === roomId && m.from !== meId && !m.read).length;
  setThread(key, { rows: [], paging: idle() });
  setInbox({ rows: snapshot.inbox.rows.filter(r => r.key !== key) });
  emit({
    groups: Object.fromEntries(Object.entries(snapshot.groups).filter(([k]) => k !== key)),
    unread: Math.max(0, snapshot.unread - unreads),
  });
  try {
    await chat.groupLeave(roomId);
    void pullBadge();
    return true;
  } catch (err) {
    setThread(key, before);
    if (row) setInbox({ rows: [...snapshot.inbox.rows, row] });
    showToast(errText(err, 'The group could not be left.'));
    void loadInbox(meId, { refresh: true });
    void pullBadge();
    return false;
  }
}

/**
 * Taking the room out of this one inbox. The crowd keeps their rows and the room keeps its
 * words, so the drawer is left alone: a sentence said inside puts the row back, and the
 * thread underneath it should already be readable rather than pulled from scratch.
 */
export async function groupHide(meId: string, roomId: string): Promise<boolean> {
  const key = roomKey(roomId);
  if (!meId || !roomId) return false;
  const row = snapshot.inbox.rows.find(r => r.key === key);
  const unreads = threadOf(key).rows
    .filter(m => m.room === roomId && m.from !== meId && !m.read).length;
  setInbox({ rows: snapshot.inbox.rows.filter(r => r.key !== key) });
  emit({ unread: Math.max(0, snapshot.unread - unreads) });
  try {
    await chat.groupHide(roomId);
    void pullBadge();
    return true;
  } catch (err) {
    if (row) setInbox({ rows: [...snapshot.inbox.rows, row] });
    showToast(errText(err, 'The conversation could not be deleted.'));
    void loadInbox(meId, { refresh: true });
    void pullBadge();
    return false;
  }
}

/**
 * Ending the room for everybody. The words go with the row, so the drawer is emptied and the
 * group record dropped rather than left to answer a read that now says "No such group.".
 */
export async function groupDelete(meId: string, roomId: string): Promise<boolean> {
  const key = roomKey(roomId);
  if (!meId || !roomId) return false;
  const before = { ...threadOf(key) };
  const row = snapshot.inbox.rows.find(r => r.key === key);
  setThread(key, { rows: [], paging: idle() });
  setInbox({ rows: snapshot.inbox.rows.filter(r => r.key !== key) });
  emit({ groups: Object.fromEntries(Object.entries(snapshot.groups).filter(([k]) => k !== key)) });
  try {
    await chat.groupDelete(roomId);
    void pullBadge();
    return true;
  } catch (err) {
    setThread(key, before);
    if (row) setInbox({ rows: [...snapshot.inbox.rows, row] });
    void loadGroupThread(meId, roomId).catch(() => {});
    showToast(errText(err, 'The group could not be deleted.'));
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
 *
 * The room tally is watched alongside it because a room is the arrival a count of
 * unread lines cannot announce. Being added sends no message, so a phone that only
 * moves its column on a growing dot never learns the new door was put in it.
 */
let badgeSeen = false;
let roomsSeen = -1;

export async function pullBadge(): Promise<void> {
  const owner = snapshot.owner;
  if (!owner) return;
  const before = snapshot.unread;
  try {
    const next = await chat.badge();
    emit({ unread: next.messages, notices: next.notifications });
    // Either direction: a room gained is a row to draw, and one lost is a row to take
    // down. The beat already asked the question, so the re-read costs nothing new.
    const moved = roomsSeen >= 0 && roomsSeen !== next.rooms;
    if ((badgeSeen && next.messages > before) || moved) void loadInbox(owner, { refresh: true });
    badgeSeen = true;
    roomsSeen = next.rooms;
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
export async function searchPeople(q: string, limit?: number): Promise<ChatPerson[]> {
  try {
    const people = await chat.people(q, limit);
    rememberAll(people);
    return people;
  } catch {
    return [];
  }
}

/** What a room's live line carries, in the same three shapes the site's sink reads. */
export interface RoomWire {
  message(row: unknown): void;
  reaction(frame: Record<string, unknown>): void;
  /** A keystroke, with the hand that made it: the id when the server carried one and
   *  the handle always, so a room can show which of its crowd is thinking. */
  typing(row?: { by?: string; id?: string | number } | null): void;
  /** Whether the line is holding the room. While it is, the poll stays quiet. */
  live(on: boolean): void;
}

/** A stream that has not said anything in this long is a line the hop dropped. */
const WIRE_QUIET_MS = 45000;
const WIRE_RETRY_MS = 5000;

/**
 * One long request wearing an EventSource's clothes.
 *
 * React Native ships no EventSource, and the backend reads a stream's seat out of the
 * `exposing_access` cookie rather than the header every other call carries, so the door
 * is opened as a long XHR with that cookie written by hand and its growing `responseText`
 * cut into frames. Nothing else about it differs from the browser's wire.
 *
 * A phone is not a browser, though: a proxy that buffers the body, or a build that will
 * not let the cookie through, is a line that never speaks. That is why `onLive` is said
 * out loud in both directions, and why a screen that cannot wait can keep a poll ready.
 */
function openEventStream(
  door: { url: string; headers: Record<string, string> } | null,
  onEvent: (name: string, row: Record<string, unknown>) => void,
  onLive: (on: boolean) => void,
): () => void {
  if (!door) {
    onLive(false);
    return () => {};
  }
  // Read off the guarded copy rather than off `door`, which a hoisted `open` below is
  // allowed to outlive the compiler's certainty about.
  const { url, headers } = door;
  let xhr: XMLHttpRequest | null = null;
  let again: ReturnType<typeof setTimeout> | null = null;
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let cutting = false;
  let buffer = '';
  let spent = 0;

  const arm = () => {
    if (quiet) clearTimeout(quiet);
    quiet = setTimeout(() => drop(), WIRE_QUIET_MS);
  };

  const cut = () => {
    if (cutting || !xhr) return;
    const body = xhr.responseText || '';
    if (body.length <= spent) return;
    cutting = true;
    buffer += body.slice(spent);
    spent = body.length;
    arm();
    // One SSE frame per blank line, with a half frame kept for the next chunk: a row
    // split across two progress events is still one row.
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end < 0) break;
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let name = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) name = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      let row: Record<string, unknown>;
      try { row = JSON.parse(data) as Record<string, unknown>; } catch { continue; }
      // A body of `null` or a bare word parses without complaint and then throws wherever
      // the wire reaches for a field, and this runs inside an XHR event that no boundary of
      // this app stands over.
      if (!row || typeof row !== 'object') continue;
      onEvent(name, row);
    }
    cutting = false;
  };

  const drop = () => {
    if (stopped) return;
    if (again) clearTimeout(again);
    if (xhr) {
      const dead = xhr;
      xhr = null;
      try { dead.abort(); } catch { /* already gone */ }
    }
    if (quiet) { clearTimeout(quiet); quiet = null; }
    onLive(false);
    if (stopped) return;
    again = setTimeout(open, WIRE_RETRY_MS);
  };

  function open() {
    if (stopped || xhr) return;
    const req = new XMLHttpRequest();
    req.open('GET', url, true);
    for (const [name, value] of Object.entries(headers)) {
      try { req.setRequestHeader(name, value); } catch { /* a header this build will not carry */ }
    }
    req.onprogress = cut;
    req.onreadystatechange = () => {
      if (req.readyState === 3 || req.readyState === 4) cut();
    };
    req.onload = () => drop();
    req.onerror = () => drop();
    req.ontimeout = () => drop();
    xhr = req;
    spent = 0;
    buffer = '';
    arm();
    try { req.send(); } catch { drop(); }
  }

  open();

  return () => {
    stopped = true;
    if (again) clearTimeout(again);
    if (quiet) clearTimeout(quiet);
    const live = xhr;
    xhr = null;
    if (live) { try { live.abort(); } catch { /* already gone */ } }
    onLive(false);
  };
}

/**
 * The room's own live line. A room never falls back to the pair's socket: that door
 * is addressed by two names and cannot carry a crowd.
 */
export function openRoomStream(roomId: string, wire: RoomWire): () => void {
  return openEventStream(chat.roomStream(roomId), (name, row) => {
    if (name === 'chat') wire.message(row.message);
    else if (name === 'reaction') wire.reaction(row);
    else if (name === 'typing') wire.typing(row as { by?: string; id?: string | number });
  }, on => wire.live(on));
}

/** What the seat's bell line carries: a notification row addressed to this member. */
export interface NoticeWire {
  bell(row: Record<string, unknown>): void;
}

/**
 * The inbox's live line, and the reason the message page keeps up with the chat.
 *
 * The badge's fifteen second beat is this line's fallback rather than its plan: a
 * column that only moves on a beat is a column where a message arrives up to a full
 * beat after the thread already showed it, which is what the reader calls late. Every
 * frame the browser's EventSource reads at the same door lands here.
 */
export function openNoticeStream(wire: NoticeWire): () => void {
  return openEventStream(chat.noticeStream(), (name, row) => {
    if (name === 'notification') wire.bell(row);
  }, () => undefined);
}

/**
 * A bell the phone heard before its next beat. The row is not built out of the frame
 * here — the column's own read answers the preview, the unread count and the order —
 * but the read is asked for now, which is the whole difference between the message
 * page moving with the chat and moving a beat after it.
 */
export function noticeArrived(row: Record<string, unknown>): void {
  const owner = snapshot.owner;
  if (!owner || Number(row.recipient) !== Number(owner)) return;
  const kind = String(row.kind || '');
  void pullBadge();
  if (kind === 'message' || kind === 'group_added' || kind === 'group_removed'
    || kind === 'group_admin' || kind === 'group_deleted') {
    void loadInbox(owner, { refresh: true });
  }
}
