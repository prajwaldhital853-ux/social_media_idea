import { api, API_BASE, mediaUrl, streamHeaders, type Page, type Query } from './api';
import { readMeta } from './meta';
import { reactionKind, reactionRank, type ReactionKind } from './feed';

// The same ceilings the site's composer and the backend both enforce.
export const WORD_LIMIT = 1000;
export const WORD_CHARS = 12000;
// The server owns this window; the menu only hides a door that would be refused.
export const EDIT_MS = 20 * 60 * 1000;
// How far above the newest row a reader may be and still count as "watching the foot".
export const FOOT_PIN = 44;
// A handful of names, not a directory: the band is there to start a chat.
export const BAND_ROWS = 6;
export const MENU_W = 176;
// The colours the site writes as literals rather than as theme tokens.
export const ON_BRAND = '#FFFFFF';
export const TICK_READ = '#FF9AA2';
export const BADGE_TICK_READ = '#E0454F';
// The name ceiling the create door answers with, so the field is stopped where the room is.
export const NAME_LIMIT = 60;

// The same faces the comment box offers, in the same order.
export const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨', '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺', '😤', '🤯', '😋', '😘', '😜', '🤗'];

export type Receipt = 'sent' | 'delivered' | 'read';

export interface ChatPerson {
  id: string;
  username: string;
  name: string;
  avatar?: string | null;
  verified?: boolean;
  /** Whether this face is at their screen. Only a room's crowd is asked, so an
   *  unanswered card stays undefined rather than being filed away as somebody away. */
  online?: boolean;
}

export interface ChatQuote {
  id: string;
  from: string;
  name: string;
  text: string;
  deleted: boolean;
}

export interface ChatMsg {
  id: string;
  from: string;
  to: string;
  text: string;
  ts: number;
  read: boolean;
  status?: Receipt;
  edited?: number;
  deleted?: boolean;
  reply?: ChatQuote | null;
  /** The conversation's unread count, which the inbox row rides on. */
  unread?: number;
  /** The room this word was said in, when it was said in one. A pair has no room. */
  room?: string;
  /** Who said it, as the server titled it. A room needs the name; a pair already knows. */
  senderName?: string;
  /** How the pair answered this sentence, in emoji rather than a number. */
  reactions?: Partial<Record<ReactionKind, number>>;
  /** This seat's own face. A frame off the wire never moves it. */
  mine?: ReactionKind;
}

/**
 * A room, as the inbox card and the info page answer it. `faces` are the members the
 * server picked to stand for the whole list on a card, `members` is everybody and only
 * arrives where a page answers it, and `count` is the real crowd.
 */
export interface ChatGroup {
  id: string;
  name: string;
  /** Who runs the room. A room whose admin signed away has none. */
  admin: string;
  /** The admin's card, so the info page can name them without a second read. */
  adminCard: ChatPerson | null;
  /** Whether this seat is that person: the add, remove and hand-over doors are theirs. */
  mine: boolean;
  faces: ChatPerson[];
  members: ChatPerson[];
  count: number;
  /** How many of that crowd are at their screen, as the room itself answered it. */
  online?: number;
  /** The room's own picture. An empty one is stood for by two member faces. */
  avatar: string;
}

/**
 * One row of the inbox: a thread with a person or a room at the other end. `key` is what
 * the column files it under and what the thread cache is held by — the member id, or
 * `g<roomId>` — the same spelling the server's inbox page answers with.
 */
export interface InboxCard {
  key: string;
  person: ChatPerson | null;
  group: ChatGroup | null;
  last: ChatMsg | null;
}

/** A room id in the shape both lists file it under, so 7 is never member 7. */
export const roomKey = (roomId: string): string => `g${roomId}`;

export interface InboxRow {
  conversation: number;
  user: { id: number | string; username?: string; name?: string; avatar_url?: string; verified?: boolean } | null;
  group?: Record<string, unknown> | null;
  last_message: Record<string, unknown> | null;
  unread: number;
}

export interface ThreadPage {
  conversation: number | null;
  results: Record<string, unknown>[];
  next_cursor: string | null;
  has_more: boolean;
}

const NE_DIGITS = '०१२३४५६७८९';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const idOf = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value);

const at = (iso: unknown): number => {
  if (!iso) return 0;
  const ms = typeof iso === 'number' ? iso : Date.parse(String(iso));
  return Number.isFinite(ms) ? ms : 0;
};

export function uid(): string {
  let out = '';
  for (let i = 0; i < 12; i += 1) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

/** Devanagari digits for the `ne` build, the way the site converts its tallies. */
export const num = (value: number | string, lang: string): string =>
  lang === 'ne' ? String(value).replace(/\d/g, (d) => NE_DIGITS[Number(d)]) : String(value);

export const capWords = (value: string, limit = WORD_LIMIT): string => {
  const scan = /\S+/g;
  let end = value.length;
  for (let n = 0; n < limit; n++) {
    const word = scan.exec(value);
    if (word === null) return value;
    end = word.index + word[0].length;
  }
  return scan.exec(value) === null ? value : value.slice(0, end);
};

export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The site's `ago`, one sentence per band, with the date only past a week. */
export function ago(ts: number, lang: string): string {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return formatDay(ts, lang, { day: 'numeric', month: 'short' });
}

/**
 * Hermes ships less ICU than a browser, so the locale-tagged formatter is tried and
 * the hand-built en-GB shape ("2 Dec 2026") is the floor rather than the fallback.
 */
export function formatDay(ts: number, lang: string, opts: Intl.DateTimeFormatOptions): string {
  const date = new Date(ts);
  let out = '';
  try {
    out = date.toLocaleDateString(lang === 'ne' ? 'ne-NP' : 'en-GB', opts);
  } catch {
    out = '';
  }
  if (!out || out === 'Invalid Date') {
    out = opts.year
      ? `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`
      : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  }
  return lang === 'ne' ? num(out, lang) : out;
}

export function mapPerson(row: unknown): ChatPerson | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const id = idOf(r.id);
  if (!id) return null;
  const username = typeof r.username === 'string' ? r.username : '';
  return {
    id,
    username,
    name: (typeof r.name === 'string' && r.name) || username,
    avatar: r.avatar_url ? mediaUrl(String(r.avatar_url)) : null,
    verified: !!r.verified,
    // A card that was never asked keeps the question unanswered rather than answering
    // it: only a room's crowd carries `online`, and a profile read must not mark a face away.
    online: r.online === undefined ? undefined : !!r.online,
  };
}

/** A row without a display name must not overwrite a real one with the handle. */
export function mergePerson(prev: ChatPerson | undefined, next: ChatPerson): ChatPerson {
  if (!prev) return next;
  return {
    id: prev.id,
    username: next.username || prev.username,
    name: next.name && next.name !== next.username ? next.name : prev.name || next.name,
    avatar: next.avatar || prev.avatar,
    verified: next.verified ?? prev.verified,
    online: next.online ?? prev.online,
  };
}

/**
 * One seat's own move on a row's mix: the face it drops loses one and the face it
 * takes gains one, so the pill under the bubble reads correctly a half-second before
 * the server agrees. A face that runs out leaves rather than sitting there at zero.
 */
export function shiftKinds(
  kinds: Partial<Record<ReactionKind, number>> | undefined,
  from: ReactionKind | undefined,
  to: ReactionKind | undefined,
): Partial<Record<ReactionKind, number>> {
  const out: Partial<Record<ReactionKind, number>> = { ...kinds };
  if (from) out[from] = Math.max(0, (out[from] || 0) - 1);
  if (to) out[to] = (out[to] || 0) + 1;
  for (const kind of Object.keys(out) as ReactionKind[]) {
    if (!out[kind]) delete out[kind];
  }
  return out;
}

/** The chips under a bubble, in the tray's own order, the way the site cuts its mix. */
export function mixOf(
  kinds: Partial<Record<ReactionKind, number>> | undefined,
): { kind: ReactionKind; n: number }[] {
  return Object.entries(kinds || {})
    .map(([kind, n]) => ({ kind: reactionKind(kind), n: Number(n) || 0 }))
    .filter(row => row.n > 0)
    .sort((a, b) => reactionRank(a.kind) - reactionRank(b.kind));
}

const kindMap = (row: unknown): Partial<Record<ReactionKind, number>> => {
  const out: Partial<Record<ReactionKind, number>> = {};
  if (row && typeof row === 'object') {
    for (const [kind, value] of Object.entries(row as Record<string, unknown>)) {
      const n = Number(value) || 0;
      if (n > 0) out[reactionKind(kind)] = n;
    }
  }
  return out;
};

/**
 * One row of a thread. `room` is the group id the word was said in; a pair passes
 * nothing and keeps its second participant as the other end of the row. A room
 * leaves `to` blank on purpose: it is a column for a person, and a group id parked
 * there would be read as one by every badge that counts `m.to === meId`.
 */
export function mapMessage(row: unknown, meId: string, otherId: string, room?: string): ChatMsg {
  const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  const sender = idOf(r.sender);
  const quote = r.reply_card as Record<string, unknown> | undefined;
  const status = r.status;
  return {
    id: idOf(r.id),
    from: sender,
    to: room ? '' : (sender === meId ? otherId : meId),
    room: room || undefined,
    senderName: typeof r.sender_name === 'string' ? r.sender_name : undefined,
    text: typeof r.text === 'string' ? r.text : '',
    ts: at(r.created_at),
    read: !!r.read_at,
    status: status === 'sent' || status === 'delivered' || status === 'read' ? status : undefined,
    edited: r.edited_at ? at(r.edited_at) : undefined,
    deleted: !!r.deleted_at,
    reactions: kindMap(r.reactions),
    mine: r.my_reaction ? reactionKind(r.my_reaction) : undefined,
    reply: quote
      ? {
        id: idOf(quote.id),
        from: idOf(quote.sender),
        name: typeof quote.name === 'string' ? quote.name : '',
        text: typeof quote.text === 'string' ? quote.text : '',
        deleted: !!quote.deleted,
      }
      : null,
  };
}

/**
 * A room, as the inbox card, the thread page and the info screen answer it.
 *
 * `members` is the whole list and only arrives where a page answers it (the info screen
 * and every door that changes the crowd); `faces` is the handful the server picked to
 * stand for a room on a card. `count` is what a row needs to say "7 members" without a
 * second read.
 */
export function mapGroup(row: unknown, members?: unknown[]): ChatGroup | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  const id = idOf(r.id);
  if (!id) return null;
  const faces = (Array.isArray(r.members) ? r.members : [])
    .map(mapPerson)
    .filter((p): p is ChatPerson => !!p);
  const everyone = (Array.isArray(members) ? members : [])
    .map(mapPerson)
    .filter((p): p is ChatPerson => !!p);
  const admin = (r.admin && typeof r.admin === 'object' ? r.admin : null) as Record<string, unknown> | null;
  return {
    id,
    name: typeof r.name === 'string' ? r.name : '',
    admin: admin ? idOf(admin.id) : '',
    adminCard: admin ? mapPerson(admin) : null,
    mine: !!r.mine,
    faces,
    avatar: typeof r.avatar_url === 'string' ? r.avatar_url : '',
    members: everyone.length ? everyone : faces,
    count: Number(r.count) || 0,
    online: r.online === undefined ? undefined : Number(r.online) || 0,
  };
}

export type ShareTarget =
  | { kind: 'post'; path: string; postId: string; index: number }
  | { kind: 'listing'; path: string; listingId: string };

/**
 * A link the thread knows how to draw as a card: a post, a reel or an advert.
 * The site routes these in-app; the app has no post screen yet, so the same card
 * opens the page it was copied from.
 */
export function shareTarget(url: string): ShareTarget | null {
  const cut = /^https?:\/\/[^/]+(\/[^?#]*)?/.exec(url);
  const path = (cut && cut[1]) || '';
  const post = /^\/post\/([^/?#]+)/.exec(path);
  if (post) return { kind: 'post', path, postId: decodeURIComponent(post[1]), index: 0 };
  const reel = /^\/video\/([^/?#]+)/.exec(path);
  if (reel) {
    const key = decodeURIComponent(reel[1]);
    const dash = key.lastIndexOf('-');
    const index = dash > 0 ? Number(key.slice(dash + 1)) : 0;
    return { kind: 'post', path, postId: dash > 0 ? key.slice(0, dash) : key, index: Number.isFinite(index) ? index : 0 };
  }
  const offer = /^\/marketplace\/([^/?#]+)/.exec(path);
  if (offer) return { kind: 'listing', path, listingId: decodeURIComponent(offer[1]) };
  return null;
}

/**
 * The app's own route for a link someone sent in a thread.
 *
 * The site and the app read the same pages, so a link copied off the browser has an
 * app screen already drawn for it. Anything the app has no screen for, and every
 * host but ours, answers null so the caller opens the browser instead.
 */
const OURS = API_BASE.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();

const ours = (host: string): boolean => {
  const h = host.toLowerCase();
  return h === OURS || h.endsWith('.exposing.online');
};

export function appPath(url: string): string | null {
  const host = /^https?:\/\/([^/?#]+)/.exec(url);
  if (!host || !ours(host[1])) return null;
  const rest = url.slice(host[0].length);
  const cut = /^([^?#]*)([^#]*)/.exec(rest);
  const path = (cut && cut[1]) || '';
  const tail = (cut && cut[2]) || '';
  const one = /^\/([^/]+)\/([^/?#]+)(\/.*)?$/.exec(path);
  const section = one ? one[1].toLowerCase() : '';
  const value = one ? decodeURIComponent(one[2]) : '';
  if (section === 'post') return `/post/${encodeURIComponent(value)}`;
  if (section === 'video') return `/video?reel=${encodeURIComponent(value)}`;
  if (section === 'marketplace') return value ? `/marketplace/${encodeURIComponent(value)}` : '/marketplace';
  if (section === 'legal') return `/legal/${encodeURIComponent(value)}`;
  if (section === 'u') {
    const sub = one && (one[3] === '/followers' || one[3] === '/following') ? one[3] : '';
    return `/u/${encodeURIComponent(value)}${sub}`;
  }
  if (section === 'messages') {
    const room = /^\/messages\/g\/([^/?#]+)$/.exec(path);
    if (room) return `/messages/g/${encodeURIComponent(decodeURIComponent(room[1]))}`;
    if (value === 'g') return '/messages';
    return one ? `/messages/${encodeURIComponent(value)}` : '/messages';
  }
  if (path === '/' || path === '') return '/feed';
  const flat = ['/feed', '/marketplace', '/messages', '/notifications', '/saved',
    '/settings', '/wallet', '/contact', '/search', '/create'].includes(path) ? path : '';
  if (flat === '/search') {
    const q = /[?&]q=([^&]*)/.exec(tail);
    return q ? `/search?q=${q[1]}` : '/search';
  }
  return flat ? `${flat}${tail}` : null;
}

export const linkOf = (text: string): string | null => {
  const hit = /https?:\/\/\S+/.exec(text);
  return hit ? hit[0] : null;
};

/** Message text split so a link can be underlined and tapped on its own. */
export function textParts(text: string): { url: boolean; part: string }[] {
  return text.split(/(https?:\/\/[^\s]+)/g).filter((p) => p !== '').map((part) => ({
    part,
    url: /^https?:\/\//.test(part),
  }));
}

export interface ShareCardData {
  title: string;
  line: string;
  art: string | null;
  video?: boolean;
}

/** The card body, read off the same doors the site's own pages use. */
export async function loadShareCard(target: ShareTarget): Promise<ShareCardData | null> {
  if (target.kind === 'listing') {
    const row = await api.get<Record<string, unknown>>(`/api/marketplace/${target.listingId}/`);
    const media = (row.media as Record<string, unknown>[] | undefined) || [];
    const shot = media.find((m) => m.type === 'image' && m.url);
    const price = Number(row.price) || 0;
    return {
      title: typeof row.title === 'string' ? row.title : '',
      line: `NPR ${price.toLocaleString('en-US')}`,
      art: shot ? mediaUrl(String(shot.url)) : null,
    };
  }
  const row = await api.get<Record<string, unknown>>(`/api/posts/${target.postId}/`);
  const media = (row.media as Record<string, unknown>[] | undefined) || [];
  const pick = (media[target.index] || media[0] || {}) as Record<string, unknown>;
  const kind = String(pick.kind || '');
  const author = row.author_name || row.author_username;
  return {
    title: typeof author === 'string' ? author : 'Exposing',
    line: typeof row.text === 'string' ? row.text : '',
    art: pick.url ? mediaUrl(String(pick.url)) : null,
    video: kind.startsWith('video'),
  };
}

/** The badge door's three counts: the chat dot, the bell, and how many rooms the
 *  reader stands in. Being added to a group sends no message, so the third number is
 *  the only news an empty room ever gets. */
export interface BadgeCounts {
  messages: number;
  notifications: number;
  rooms: number;
}

export interface ChatDoors {
  messagesOff(): Promise<boolean>;
  inbox(meId: string, cursor?: string): Promise<{ rows: InboxCard[]; band: ChatPerson[]; next: string | null; hasMore: boolean }>;
  thread(username: string, meId: string, otherId: string, cursor?: string): Promise<{ rows: ChatMsg[]; next: string | null; hasMore: boolean }>;
  send(username: string, body: string, promo?: string, replyTo?: string): Promise<Record<string, unknown>>;
  markRead(username: string): Promise<number>;
  typing(username: string): Promise<unknown>;
  edit(id: string, body: string, meId: string, otherId: string, room?: string): Promise<ChatMsg>;
  retract(id: string): Promise<unknown>;
  react(id: string, kind: ReactionKind): Promise<unknown>;
  unreact(id: string): Promise<unknown>;
  hide(username: string): Promise<unknown>;
  people(q: string, limit?: number): Promise<ChatPerson[]>;
  person(username: string): Promise<ChatPerson | null>;
  badge(): Promise<BadgeCounts>;
  /** The room's own page: what it is called, who runs it and every face inside. */
  groupInfo(id: string): Promise<{ group: ChatGroup | null; members: ChatPerson[]; unread: number }>;
  /** Who of this room is at their screen, asked on its own, so a header can keep it fresh. */
  groupPresence(id: string): Promise<{ count: number; online: number; members: ChatPerson[] }>;
  /** Which of the crowd has passed one line, and which has not. */
  groupReads(id: string, messageId: string): Promise<{ read: ChatPerson[]; notRead: ChatPerson[]; total: number }>;
  /** One page of a room's words, with the room itself at its head. */
  groupThread(id: string, meId: string, cursor?: string): Promise<{ group: ChatGroup | null; rows: ChatMsg[]; next: string | null; hasMore: boolean; unread: number }>;
  groupCreate(name: string, memberIds: string[], text?: string, avatarUrl?: string): Promise<{ group: ChatGroup | null; card: InboxCard | null; message: Record<string, unknown> | null }>;
  groupSend(id: string, body: string, replyTo?: string): Promise<Record<string, unknown>>;
  groupRead(id: string): Promise<number>;
  groupTyping(id: string): Promise<unknown>;
  groupAdd(id: string, memberIds: string[]): Promise<{ group: ChatGroup | null; members: ChatPerson[] }>;
  groupRemove(id: string, memberId: string): Promise<{ group: ChatGroup | null; members: ChatPerson[] }>;
  groupTransfer(id: string, memberId: string): Promise<{ group: ChatGroup | null; members: ChatPerson[] }>;
  groupLeave(id: string): Promise<unknown>;
  /** Take the room out of this inbox only. A word said inside puts it back. */
  groupHide(id: string): Promise<unknown>;
  /** End the room for everybody. The admin's door; the server refuses the rest. */
  groupDelete(id: string): Promise<unknown>;
  roomStream(id: string): { url: string; headers: Record<string, string> } | null;
  /** This seat's own bell line: every notification addressed to the member. */
  noticeStream(): { url: string; headers: Record<string, string> } | null;
}

/** One page of the room's own answers, cut to the two keys every write door speaks in. */
function roomPage(row: Record<string, unknown> | null): { group: ChatGroup | null; members: ChatPerson[] } {
  const group = mapGroup(row?.group, Array.isArray(row?.members) ? row?.members : undefined);
  const members = (Array.isArray(row?.members) ? row?.members : [])
    .map(mapPerson)
    .filter((p): p is ChatPerson => !!p);
  return { group, members: members.length ? members : (group?.members || []) };
}

const cards = (rows: unknown): ChatPerson[] => (Array.isArray(rows) ? rows : [])
  .map(mapPerson)
  .filter((p): p is ChatPerson => !!p);

export const chat: ChatDoors = {
  async messagesOff() {
    // Only an explicit `false` closes the door, the way the site reads its config.
    const meta = await readMeta();
    const features = meta?.features as Record<string, unknown> | undefined;
    return features?.messages === false;
  },
  async inbox(meId, cursor) {
    const query: Query = cursor ? { cursor } : {};
    const page = await api.get<Page<InboxRow>>('/api/messages/inbox/', query);
    const rows = (Array.isArray(page.results) ? page.results : []).reduce<InboxCard[]>((out, row) => {
      const count = Number(row.unread) || 0;
      // A room's row carries a `group` instead of a `user`, and its words belong to the
      // room rather than to a pair, so the message is mapped with the room id and no `to`.
      if (row.group) {
        const group = mapGroup(row.group);
        if (!group) return out;
        const last = row.last_message
          ? { ...mapMessage(row.last_message, meId, '', group.id), unread: count }
          : null;
        out.push({ key: roomKey(group.id), person: null, group, last });
        return out;
      }
      const person = mapPerson(row.user);
      if (!person) return out;
      const last = row.last_message
        ? { ...mapMessage(row.last_message, meId, person.id), unread: count }
        : null;
      out.push({ key: person.id, person, group: null, last });
      return out;
    }, []);
    const mutuals = ((page as unknown as { mutuals?: { user: unknown }[] }).mutuals) || [];
    const band = mutuals.map((row) => mapPerson(row.user)).filter((p): p is ChatPerson => !!p);
    return { rows, band, next: page.next_cursor, hasMore: page.has_more };
  },
  async thread(username, meId, otherId, cursor) {
    const page = await api.get<ThreadPage>(`/api/messages/${username}/`, cursor ? { cursor } : undefined);
    return {
      rows: (Array.isArray(page.results) ? page.results : []).map((row) => mapMessage(row, meId, otherId)),
      next: page.next_cursor,
      hasMore: page.has_more,
    };
  },
  send(username, body, promo, replyTo) {
    return api.post<Record<string, unknown>>(`/api/messages/${username}/`, {
      text: body,
      ...(promo ? { promo } : {}),
      ...(replyTo ? { reply: replyTo } : {}),
    });
  },
  async markRead(username) {
    const row = await api.post<Record<string, unknown>>(`/api/messages/${username}/read/`, {});
    return Number(row?.notifications) || 0;
  },
  typing(username) {
    return api.post(`/api/messages/${username}/typing/`, {});
  },
  async edit(id, body, meId, otherId, room) {
    const row = await api.patch<Record<string, unknown>>(`/api/messages/item/${id}/edit/`, { text: body });
    return mapMessage(row, meId, otherId, room);
  },
  retract(id) {
    return api.del(`/api/messages/item/${id}/delete/`);
  },
  react(id, kind) {
    return api.post('/api/reactions/', { target_type: 'message', target_id: id, kind });
  },
  unreact(id) {
    return api.del('/api/reactions/toggle/', { target_type: 'message', target_id: id });
  },
  hide(username) {
    return api.del(`/api/messages/${username}/conversation/`);
  },
  async people(q, limit) {
    const needle = (q || '').trim();
    // The same two doors the site's composer stands on: the short list of people this
    // reader might actually write to until a name is typed, the whole roster after that.
    const query: Query = needle
      ? { q: needle, ...(limit ? { limit } : {}) }
      : { ...(limit ? { limit } : {}) };
    const page = await api.get<Page<unknown>>(needle ? '/api/users/' : '/api/users/suggested/', query);
    return (Array.isArray(page.results) ? page.results : []).map((row) => mapPerson(row)).filter((p): p is ChatPerson => !!p);
  },
  async person(username) {
    const row = await api.get<Record<string, unknown>>(`/api/profiles/${username}/`);
    return mapPerson(row);
  },
  async badge() {
    // One door answers every count, so the bell travels with the chat dot.
    const row = await api.get<Record<string, unknown>>('/api/notifications/unread/');
    return {
      messages: Number(row?.messages) || 0,
      notifications: Number(row?.unread) || 0,
      rooms: Number(row?.rooms) || 0,
    };
  },
  async groupInfo(id) {
    const page = await api.get<Record<string, unknown>>(`/api/messages/groups/${id}/info/`);
    const room = roomPage(page);
    // The crowd's own tally rides at the top of the answer rather than inside the room's
    // card, so the info page's group learns who is at their screen from there.
    if (room.group && page.online !== undefined) room.group.online = Number(page.online) || 0;
    return { group: room.group, members: room.members, unread: Number(page?.unread) || 0 };
  },
  async groupPresence(id) {
    const page = await api.get<Record<string, unknown>>(`/api/messages/groups/${id}/presence/`);
    const inside = cards(page.members);
    return {
      count: Number(page.count) || inside.length,
      online: Number(page.online) || inside.length,
      members: inside,
    };
  },
  async groupReads(id, messageId) {
    const page = await api.get<Record<string, unknown>>(`/api/messages/groups/${id}/reads/`, {
      message: messageId,
    });
    return {
      read: cards(page.read),
      notRead: cards(page.not_read),
      total: Number(page.total) || 0,
    };
  },
  async groupThread(id, meId, cursor) {
    const page = await api.get<Record<string, unknown>>(
      `/api/messages/groups/${id}/`,
      cursor ? { cursor } : undefined,
    );
    const rows = ((page.results as Record<string, unknown>[]) || []).map(row => mapMessage(row, meId, '', id));
    return {
      // A thread page answers the room's own card: its name, its admin and the handful
      // of faces that stand for it. The whole crowd is the info door's business.
      group: mapGroup(page.group),
      rows,
      next: (page.next_cursor as string) || null,
      hasMore: page.has_more === true,
      unread: Number(page.unread) || 0,
    };
  },
  async groupCreate(name, memberIds, text, avatarUrl) {
    const first = (text || '').trim();
    const face = (avatarUrl || '').trim();
    const page = await api.post<Record<string, unknown>>('/api/messages/groups/', {
      name, members: memberIds,
      ...(first ? { text: first } : {}), ...(face ? { avatar_url: face } : {}),
    });
    const room = (page.group as Record<string, unknown> | undefined) || null;
    const roster = room?.members;
    const group = mapGroup(page.group, Array.isArray(roster) ? roster : undefined);
    // The create answers with the inbox row itself, which is why the new room is already
    // sitting at the head when the thread opens. The room id is its own, so the message
    // under the card is read as the room's rather than a pair's.
    const card = (page.card as Record<string, unknown> | null) || null;
    const id = group?.id || '';
    return {
      group,
      card: card
        ? {
          key: roomKey(id || idOf((card.group as Record<string, unknown> | undefined)?.id)),
          person: mapPerson(card.user),
          group: mapGroup(card.group),
          last: card.last_message
            ? { ...mapMessage(card.last_message, '', '', id), unread: Number(card.unread) || 0 }
            : null,
        }
        : null,
      message: (page.message as Record<string, unknown> | null) || null,
    };
  },
  groupSend(id, body, replyTo) {
    return api.post<Record<string, unknown>>(`/api/messages/groups/${id}/`, {
      text: body,
      ...(replyTo ? { reply: replyTo } : {}),
    });
  },
  async groupRead(id) {
    const row = await api.post<Record<string, unknown>>(`/api/messages/groups/${id}/read/`, {});
    return Number(row?.read) || 0;
  },
  groupTyping(id) {
    return api.post(`/api/messages/groups/${id}/typing/`, {});
  },
  groupAdd(id, memberIds) {
    return api.post<Record<string, unknown>>(`/api/messages/groups/${id}/add/`, { members: memberIds })
      .then(roomPage);
  },
  groupRemove(id, memberId) {
    return api.post<Record<string, unknown>>(`/api/messages/groups/${id}/remove/`, { members: [memberId] })
      .then(roomPage);
  },
  groupTransfer(id, memberId) {
    return api.post<Record<string, unknown>>(`/api/messages/groups/${id}/transfer/`, { member: memberId })
      .then(roomPage);
  },
  groupLeave(id) {
    return api.post(`/api/messages/groups/${id}/leave/`, {});
  },
  groupHide(id) {
    return api.post(`/api/messages/groups/${id}/conversation/`, {});
  },
  groupDelete(id) {
    return api.post(`/api/messages/groups/${id}/delete/`, {});
  },
  roomStream(id) {
    // The door reads the same seat the REST views decode, but it reads it out of a
    // cookie rather than an Authorization line, and a phone hands its jar to nobody.
    // So the token this app keeps for itself is written in by hand, and a seat that
    // has not been minted yet is a stream not worth opening: the caller polls.
    const headers = streamHeaders();
    if (!headers.Authorization) return null;
    return {
      url: `${API_BASE}/api/messages/groups/${id}/stream/`,
      headers,
    };
  },
  noticeStream() {
    const headers = streamHeaders();
    if (!headers.Authorization) return null;
    return {
      url: `${API_BASE}/api/notifications/stream/`,
      headers,
    };
  },
};

export { mediaUrl };
