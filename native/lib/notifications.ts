import { useSyncExternalStore } from 'react';
import { Vibration } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, api, type Page } from './api';
import { refreshGraph, rememberAsks } from './graph';
import { mapPerson, type Person } from './feed';

/**
 * The bell's own list, held once for the whole app the way the inbox is.
 *
 * Two doors carry it: `/api/notifications/` pages the rows newest first, ten at a
 * time, and `/api/notifications/unread/` answers the one number the bar paints. The
 * app has no live wire, so the badge is polled on the same 15s beat the chat badge
 * already keeps, and a count that grew is the only news the phone gets.
 *
 * `unread` is the server's own total rather than a count of the window this list
 * happens to hold: a bar that numbered only the ten rows on screen would go quiet
 * about everything still waiting past them.
 */

export type NoteKind =
  | 'follow' | 'reaction' | 'comment' | 'message' | 'coins' | 'promotion' | 'warning' | 'system'
  | 'group_added' | 'group_removed' | 'group_admin' | 'group_deleted';

// The same folding the site's dto.ts applies: three server kinds are one shape on a
// row, and a kind this app has never met still has to paint something.
const KINDS: Record<string, NoteKind> = {
  follow: 'follow', follow_request: 'follow', follow_accept: 'follow',
  reaction: 'reaction', comment: 'comment', reply: 'comment',
  message: 'message', system: 'system', promotion: 'promotion',
  coins: 'coins', warning: 'warning',
  group_added: 'group_added', group_removed: 'group_removed', group_admin: 'group_admin',
  group_deleted: 'group_deleted',
};

/** The site's own localStorage name, so a preference reads the same in both places. */
export const SOUND_KEY = 'exposing-sound';

export interface Note {
  id: number;
  kind: NoteKind;
  text: string;
  ts: number;
  read: boolean;
  actor?: Person;
  /** Where a tap lands: a route this app carries, or a page only the site has. */
  to?: Landing;
}

/**
 * The same doors lib/dto.ts opens on the site, named instead of spelled, so the
 * screen can hand each one to the router in the shape the router expects.
 */
export type Landing =
  | { app: 'thread'; handle: string }
  | { app: 'room'; id: string }
  | { app: 'inbox' }
  | { app: 'post'; id: string }
  | { app: 'listing'; id: string }
  | { app: 'profile'; handle: string }
  | { app: 'wallet' }
  | { app: 'walletProof'; id: string }
  | { app: 'walletPromotions' }
  | { web: string };

interface Snapshot {
  owner: string;
  rows: Note[];
  cursor: string | null;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  error: string;
  /** The server's own total, not this window's: the bar counts what is waiting. */
  unread: number;
  sound: boolean;
}

let snap: Snapshot = {
  owner: '', rows: [], cursor: null, hasMore: false, loaded: false,
  loading: false, error: '', unread: 0, sound: true,
};

const subs = new Set<() => void>();

function emit(next: Partial<Snapshot>): void {
  snap = { ...snap, ...next };
  for (const fn of subs) fn();
}

export function useNotes(): Snapshot {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
    () => snap,
    () => snap,
  );
}

/** The site's `hrefOf`, in the routes this app actually has. A push card names the
    same four fields a bell row does, so the tap lands on the page a tap in the list
    would have opened. */
export function landingOf(kind: NoteKind, target: string, targetId: string, handle: string): Landing | undefined {
  // A word said in a room is read in the room, and all three bells about it — the added,
  // the taken out, the handed over — carry the group as their target. Read before the
  // message branch, or a room's bell would walk you to the sender's private thread.
  if (target === 'group') return targetId ? { app: 'room', id: targetId } : { app: 'inbox' };
  // A message bell names its sender as target_type='user', so it is read first:
  // the row has to land in the thread, not on the sender's profile.
  if (kind === 'message') return handle ? { app: 'thread', handle } : { app: 'inbox' };
  if (target === 'post') return { app: 'post', id: targetId };
  if (target === 'listing') return { app: 'listing', id: targetId };
  if (target === 'user') return handle ? { app: 'profile', handle } : { app: 'inbox' };
  // The three money rows have real pages in this app now, so they land there the way
  // the site lands them. A request for proof is a question about one open purchase.
  if (target === 'coin_proof') return { app: 'walletProof', id: targetId };
  // The member answered the ask, and the proof sits in the console queue rather than
  // on any member screen, so this one still belongs to the site.
  if (target === 'coin_request') return { web: '/admin' };
  if (target === 'wallet') return { app: 'wallet' };
  if (target === 'promotion') return { app: 'walletPromotions' };
  return undefined;
}

export function mapNote(row: Record<string, unknown>): Note {
  const kind = KINDS[String(row.kind)] || 'system';
  const id = Number(row.id);
  const card = (row.actor_card || undefined) as Record<string, unknown> | undefined;
  const handle = String(row.actor_username || '') || String(card?.username || '');
  return {
    id,
    kind,
    text: String(row.text || ''),
    ts: row.created_at ? new Date(String(row.created_at)).getTime() : 0,
    read: !!row.read_at,
    actor: card ? mapPerson(card) : undefined,
    // A warning is not a look at the thing it was about: it is the notice itself,
    // and the page that quotes it is a page this app does not carry.
    to: kind === 'warning' ? { web: `/notifications/${id}` } : landingOf(kind, String(row.target_type || ''), String(row.target_id || ''), handle),
  };
}

/**
 * The asks waiting on this seat, and the edge states the rows about them print.
 *
 * The site keeps both directions of the follow graph in one store its session read
 * hydrates, so a bell row can answer a request on the spot. The phone holds neither:
 * the asks come from their own door, and every account a follow bell names gets its
 * state read again, or a request the other side answered upstairs would go on reading
 * "Requested" down here forever.
 */
function settleFollows(rows: Note[]): void {
  const names = rows.filter(r => r.kind === 'follow' && r.actor?.username).map(r => r.actor!.username);
  for (const name of new Set(names)) refreshGraph(name);
  api.get<{ results?: Record<string, unknown>[] }>('/api/follows/requests/')
    .then((page) => rememberAsks((page?.results || []).map(row => ({
      username: String(row.username || ''),
      request_id: Number(row.request_id),
    }))))
    .catch(() => rememberAsks([]));
}

/** Page one. A refresh takes the server's window whole, so a row that went away stays gone. */
export async function loadNotes(owner: string, opts?: { refresh?: boolean }): Promise<void> {
  if (!owner || snap.loading) return;
  if (snap.loaded && snap.owner === owner && !opts?.refresh) return;
  emit({ owner, loading: true, error: '' });
  try {
    const page = await api.get<Page<Record<string, unknown>>>('/api/notifications/');
    const rows = (page.results || []).map(mapNote);
    emit({
      rows,
      cursor: page.next_cursor || null,
      hasMore: page.has_more === true,
      loaded: true,
      loading: false,
      error: '',
    });
    settleFollows(rows);
  } catch (err) {
    emit({
      loaded: snap.owner === owner ? snap.loaded : false,
      loading: false,
      error: err instanceof ApiError ? err.detail : 'Could not load this list.',
    });
  }
}

/** The next ten, under what the reader already walked past. */
export async function loadNotesMore(): Promise<void> {
  if (snap.loading || !snap.hasMore || !snap.cursor) return;
  emit({ loading: true, error: '' });
  try {
    const page = await api.get<Page<Record<string, unknown>>>('/api/notifications/', { cursor: snap.cursor });
    const seen = new Set(snap.rows.map(r => r.id));
    const rows = (page.results || []).map(mapNote).filter(r => !seen.has(r.id));
    emit({
      rows: [...snap.rows, ...rows],
      cursor: page.next_cursor || null,
      hasMore: page.has_more === true,
      loading: false,
      error: '',
    });
    settleFollows(rows);
  } catch (err) {
    emit({
      loading: false,
      error: err instanceof ApiError ? err.detail : 'Could not load this list.',
    });
  }
}

/**
 * A read the phone asked for is a read the next poll must not argue with. The number
 * the bar paints is a second behind the write that changed it, so a poll that started
 * before the tap lands carries the old count back onto the bell.
 */
let quietUntil = 0;

/**
 * The tick, and the same call the page makes for itself when it opens: the empty
 * body reads every row the seat has, however far past this window it sits.
 */
export async function markAllRead(): Promise<boolean> {
  const rows = snap.rows;
  const before = snap.unread;
  quietUntil = Date.now() + 4000;
  emit({ rows: rows.map(r => (r.read ? r : { ...r, read: true })), unread: 0 });
  try {
    await api.post('/api/notifications/read/', {});
    return true;
  } catch {
    quietUntil = 0;
    emit({ rows, unread: before });
    return false;
  }
}

/** One row, tapped open. The site reads the row it left for; this does the same. */
export async function markRead(id: number): Promise<void> {
  if (!id) return;
  const row = snap.rows.find(r => r.id === id);
  if (!row || row.read) return;
  const wasUnread = snap.unread;
  quietUntil = Date.now() + 4000;
  emit({
    rows: snap.rows.map(r => (r.id === id ? { ...r, read: true } : r)),
    unread: Math.max(0, snap.unread - 1),
  });
  try {
    await api.post('/api/notifications/read/', { ids: [id] });
  } catch {
    quietUntil = 0;
    emit({ rows: snap.rows.map(r => (r.id === id ? row : r)), unread: wasUnread });
  }
}

/**
 * The route a bell opens, in the shape `usePathname` reports it. An empty string means
 * no route in this app does: the notice is either the browser's page or its own row.
 *
 * Every branch below names a segment of a real route, so a row that arrived without the
 * id or the handle it is about answers with nothing. `app/_layout.tsx` pushes this string
 * from the phone's own notification listener, which is not inside any boundary: an ask for
 * `/post/` with no post on the end is a route expo-router refuses to find, and a throw
 * nobody can catch is how a tapped card used to close the app.
 */
export function landingPath(to?: Landing): string {
  if (!to) return '';
  if ('web' in to) return '';
  if (to.app === 'thread') return to.handle ? `/messages/${to.handle}` : '';
  if (to.app === 'room') return to.id ? `/messages/g/${to.id}` : '';
  if (to.app === 'inbox') return '/messages';
  if (to.app === 'post') return to.id ? `/post/${to.id}` : '';
  if (to.app === 'listing') return to.id ? `/marketplace/${to.id}` : '';
  if (to.app === 'profile') return to.handle ? `/u/${to.handle}` : '';
  if (to.app === 'wallet') return '/wallet';
  if (to.app === 'walletProof') return to.id ? `/wallet/proof/${to.id}` : '';
  if (to.app === 'walletPromotions') return '/wallet/promotions';
  return '';
}

/**
 * A bell is only read once the thing it rang about has been looked at. Every unread row
 * that opens the page the reader is now standing on gets its read stamp, which is also
 * what makes walking into a profile on purpose clear the follow bells about it.
 */
export function readLandedOn(path: string): void {
  if (!path || !snap.rows.length) return;
  const here = (path.replace(/\/+$/, '') || '/').toLowerCase();
  const ids = snap.rows
    .filter(r => !r.read && landingPath(r.to) !== '' && landingPath(r.to).toLowerCase() === here)
    .map(r => r.id);
  if (!ids.length) return;
  void markIdsRead(ids);
}

/** A run of rows cleared by one arrival, paid for with a single write. */
async function markIdsRead(ids: number[]): Promise<void> {
  const before = snap.rows;
  const wasUnread = snap.unread;
  quietUntil = Date.now() + 4000;
  const hit = new Set(ids);
  emit({
    rows: snap.rows.map(r => (hit.has(r.id) && !r.read ? { ...r, read: true } : r)),
    unread: Math.max(0, snap.unread - ids.length),
  });
  try {
    await api.post('/api/notifications/read/', { ids });
  } catch {
    quietUntil = 0;
    emit({ rows: before, unread: wasUnread });
  }
}

/** The bar's number. A count that grew while the phone was open is worth a buzz. */
export async function pullNotesBadge(): Promise<void> {
  if (Date.now() < quietUntil) return;
  try {
    const row = await api.get<Record<string, unknown>>('/api/notifications/unread/');
    const next = Number(row?.unread) || 0;
    const grew = snap.owner !== '' && snap.unread > 0 && next > snap.unread;
    emit({ unread: next });
    if (grew && snap.sound) Vibration.vibrate(24);
  } catch { /* a badge a beat behind is not worth interrupting anyone for */ }
}

let watch: ReturnType<typeof setInterval> | null = null;

/** One wire for the whole app: the bell on every bar reads the same number. */
export function startNotesWatch(owner: string): () => void {
  if (snap.owner !== owner) emit({ owner, rows: [], cursor: null, hasMore: false, loaded: false, error: '' });
  void pullNotesBadge();
  if (watch) clearInterval(watch);
  watch = setInterval(() => void pullNotesBadge(), 15000);
  return () => {
    if (watch) clearInterval(watch);
    watch = null;
  };
}

export function clearNotes(): void {
  if (watch) clearInterval(watch);
  watch = null;
  emit({ owner: '', rows: [], cursor: null, hasMore: false, loaded: false, loading: false, error: '', unread: 0 });
}

/**
 * The site's chime switch, kept on the phone the same way the browser keeps it. The
 * app ships no audio package, so what this decides is the buzz a new bell arrives
 * with: on answers one short tick, off says nothing at all.
 */
export async function readSoundPreference(): Promise<void> {
  try {
    const saved = await AsyncStorage.getItem(SOUND_KEY);
    emit({ sound: saved !== 'off' });
  } catch { /* the default is the site's: on */ }
}

export function toggleSound(): void {
  const next = !snap.sound;
  emit({ sound: next });
  void AsyncStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
}
