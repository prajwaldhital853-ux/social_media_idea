import { Database, Group, User } from './types';

/**
 * The client cache that components render from.
 *
 * `merge` applies a server fragment onto the cache: entities are upserted by id,
 * edges (follows, reactions) by their natural key, and the save lists are
 * replaced because the server sends the whole set. Nothing here knows about
 * HTTP — it only keeps the view-model consistent when a page arrives, possibly
 * for a second or third time with different counters.
 */

export type Fragment = Partial<Pick<
  Database,
  | 'users' | 'posts' | 'comments' | 'listings' | 'reactions' | 'promotions'
  | 'notifications' | 'messages' | 'follows' | 'reports' | 'audit' | 'ledger'
  | 'coinRequests' | 'saves' | 'listingSaves' | 'groups'
>> & {
  /** The account row this seat just wrote, blanks and all. */
  saved?: User[];
  /** The seat whose per-user answers this page carries; a page fetched before the session read has none. */
  me?: string | null;
  /** The totals one profile read answered, keyed by the handle it was asked for. A page of
   *  posts can only ever understate them, so they travel apart. */
  personStats?: Database['personStats'];
};

function byId<T extends { id: string }>(existing: T[], incoming: T[], keep?: (a: T, b: T) => T): T[] {
  const index = new Map(existing.map(row => [row.id, row] as [string, T]));
  for (const row of incoming) {
    const current = index.get(row.id) as any;
    index.set(row.id, (current && keep ? keep(current, row) : row) as any);
  }
  return Array.from(index.values());
}

/**
 * A thin person card (feed author, follower row) must not wipe the richer
 * record the session already holds — only non-empty fields carry over.
 */
function keepProfile(current: User, incoming: User): User {
  const merged: any = { ...current };
  for (const [key, value] of Object.entries(incoming)) {
    if (value === '' || value === null || value === undefined) continue;
    if (key === 'coins' && !value) continue;
    merged[key] = value;
  }
  return merged as User;
}

/**
 * A room's record is answered at three different depths, and the shallowest of
 * them must not throw away the deepest: an inbox card carries four faces, the
 * info page carries the crowd, and the column re-reads itself while the reader is
 * looking at the list. So an answer that says nothing about the members keeps what
 * the cache already learned.
 */
function keepRoom(current: Group, incoming: Group): Group {
  const merged: Group = { ...current, ...incoming };
  if (!incoming.faces) merged.faces = current.faces;
  if (!incoming.members) merged.members = current.members;
  if (!incoming.name) merged.name = current.name;
  if (incoming.count === undefined) merged.count = current.count;
  return merged;
}

function upsertBy<T extends Record<string, any>>(existing: T[], incoming: T[], keys: string[]): T[] {
  const keyOf = (row: T) => keys.map(k => String(row[k] ?? '')).join('|');
  const index = new Map(existing.map(row => [keyOf(row), row] as [string, T]));
  for (const row of incoming) index.set(keyOf(row), row);
  return Array.from(index.values());
}

/**
 * A page that answers what this seat has reacted to also retires the cache's
 * older answers for the very posts and comments it covers: a like removed on
 * the other device must not sit here forever still wearing the seat's name.
 * A page fetched before the session read carries no seat and answers nothing.
 */
function retiredOwn(
  rows: Database['reactions'], me: string,
  posts?: { id: string }[], comments?: { id: string }[],
): Database['reactions'] {
  const postIds = (posts || []).map(p => p.id);
  const commentIds = (comments || []).map(c => c.id);
  if (!postIds.length && !commentIds.length) return rows;
  return rows.filter(r => {
    if (r.uid !== me) return true;
    if (r.targetType === 'post' && postIds.includes(r.targetId)) return false;
    if (r.targetType === 'media' && postIds.some(pid => r.targetId.startsWith(`${pid}#m`))) return false;
    if (r.targetType === 'comment' && commentIds.includes(r.targetId)) return false;
    return true;
  });
}

export function merge(db: Database, frag: Fragment): Database {
  const next: Database = { ...db };
  if (frag.users) next.users = byId(db.users, frag.users, keepProfile) as User[];
  // A row the seat just wrote is taken as it came back, empty values included.
  // `keepProfile` is there so a thin card cannot erase a richer record, but the
  // answer to a PATCH is not a card that forgot a field — a cleared cover and a
  // blank bio are the whole point of the write, and skipping them left the old
  // picture on the screen no matter what the server had just agreed to.
  if (frag.saved) next.users = byId(next.users, frag.saved) as User[];
  if (frag.posts) next.posts = byId(db.posts, frag.posts);
  if (frag.comments) next.comments = byId(db.comments, frag.comments);
  if (frag.listings) next.listings = byId(db.listings, frag.listings);
  if (frag.promotions) next.promotions = byId(db.promotions, frag.promotions);
  if (frag.notifications) next.notifications = byId(db.notifications, frag.notifications);
  if (frag.messages) next.messages = byId(db.messages, frag.messages);
  if (frag.reports) next.reports = byId(db.reports, frag.reports);
  if (frag.audit) next.audit = byId(db.audit, frag.audit);
  if (frag.coinRequests) next.coinRequests = byId(db.coinRequests, frag.coinRequests);
  const settled = frag.me
    ? retiredOwn(db.reactions, frag.me, frag.posts, frag.comments)
    : db.reactions;
  if (frag.reactions) next.reactions = upsertBy(settled, frag.reactions, ['targetType', 'targetId', 'uid']);
  else if (settled !== db.reactions) next.reactions = settled;
  if (frag.follows) next.follows = upsertBy(db.follows, frag.follows, ['follower', 'following']);
  if (frag.saves) next.saves = frag.saves;
  if (frag.listingSaves) next.listingSaves = frag.listingSaves;
  // Upserted, not replaced: the ledger arrives one keyset page at a time, and
  // page two must not drop the rows page one already showed.
  if (frag.ledger) next.ledger = byId(db.ledger, frag.ledger);
  if (frag.groups) next.groups = byId(db.groups || [], frag.groups, keepRoom) as Group[];
  if (frag.personStats) next.personStats = { ...(db.personStats || {}), ...frag.personStats };
  return next;
}
