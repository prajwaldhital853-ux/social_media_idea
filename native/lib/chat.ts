import { api, mediaUrl, type Page, type Query } from './api';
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

// The same faces the comment box offers, in the same order.
export const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨', '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺', '😤', '🤯', '😋', '😘', '😜', '🤗'];

export type Receipt = 'sent' | 'delivered' | 'read';

export interface ChatPerson {
  id: string;
  username: string;
  name: string;
  avatar?: string | null;
  verified?: boolean;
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
  /** How the pair answered this sentence, in emoji rather than a number. */
  reactions?: Partial<Record<ReactionKind, number>>;
  /** This seat's own face. A frame off the wire never moves it. */
  mine?: ReactionKind;
}

export interface InboxRow {
  conversation: number;
  user: { id: number | string; username?: string; name?: string; avatar_url?: string; verified?: boolean } | null;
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

export function mapMessage(row: unknown, meId: string, otherId: string): ChatMsg {
  const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
  const sender = idOf(r.sender);
  const quote = r.reply_card as Record<string, unknown> | undefined;
  const status = r.status;
  return {
    id: idOf(r.id),
    from: sender,
    to: sender === meId ? otherId : meId,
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

export const linkOf = (text: string): string | null => {
  const hit = /https?:\/\/\S+/.exec(text);
  return hit ? hit[0] : null;
}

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

/** Both halves of the badge door: the chat dot and the bell. */
export interface BadgeCounts {
  messages: number;
  notifications: number;
}

export interface ChatDoors {
  messagesOff(): Promise<boolean>;
  inbox(meId: string, cursor?: string): Promise<{ rows: { person: ChatPerson; last: ChatMsg | null }[]; band: ChatPerson[]; next: string | null; hasMore: boolean }>;
  thread(username: string, meId: string, otherId: string, cursor?: string): Promise<{ rows: ChatMsg[]; next: string | null; hasMore: boolean }>;
  send(username: string, body: string, promo?: string, replyTo?: string): Promise<Record<string, unknown>>;
  markRead(username: string): Promise<number>;
  typing(username: string): Promise<unknown>;
  edit(id: string, body: string, meId: string, otherId: string): Promise<ChatMsg>;
  retract(id: string): Promise<unknown>;
  react(id: string, kind: ReactionKind): Promise<unknown>;
  unreact(id: string): Promise<unknown>;
  hide(username: string): Promise<unknown>;
  people(q: string): Promise<ChatPerson[]>;
  person(username: string): Promise<ChatPerson | null>;
  badge(): Promise<BadgeCounts>;
}

export const chat: ChatDoors = {
  async messagesOff() {
    // Only an explicit `false` closes the door, the way the site reads its config.
    const meta = await api.get<Record<string, unknown>>('/api/meta/');
    const features = meta?.features as Record<string, unknown> | undefined;
    return features?.messages === false;
  },
  async inbox(meId, cursor) {
    const query: Query = cursor ? { cursor } : undefined;
    const page = await api.get<Page<InboxRow>>('/api/messages/inbox/', query);
    const rows = page.results.reduce<{ person: ChatPerson; last: ChatMsg | null }[]>((out, row) => {
      const person = mapPerson(row.user);
      if (!person) return out;
      const count = Number(row.unread) || 0;
      // The count describes the conversation, so it rides on that row's last message.
      const last = row.last_message
        ? { ...mapMessage(row.last_message, meId, person.id), unread: count }
        : null;
      out.push({ person, last });
      return out;
    }, []);
    const mutuals = ((page as unknown as { mutuals?: { user: unknown }[] }).mutuals) || [];
    const band = mutuals.map((row) => mapPerson(row.user)).filter((p): p is ChatPerson => !!p);
    return { rows, band, next: page.next_cursor, hasMore: page.has_more };
  },
  async thread(username, meId, otherId, cursor) {
    const page = await api.get<ThreadPage>(`/api/messages/${username}/`, cursor ? { cursor } : undefined);
    return {
      rows: page.results.map((row) => mapMessage(row, meId, otherId)),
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
  async edit(id, body, meId, otherId) {
    const row = await api.patch<Record<string, unknown>>(`/api/messages/item/${id}/edit/`, { text: body });
    return mapMessage(row, meId, otherId);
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
  async people(q) {
    const page = await api.get<Page<unknown>>('/api/users/', q ? { q } : undefined);
    return page.results.map((row) => mapPerson(row)).filter((p): p is ChatPerson => !!p);
  },
  async person(username) {
    const row = await api.get<Record<string, unknown>>(`/api/profiles/${username}/`);
    return mapPerson(row);
  },
  async badge() {
    // One door answers both counts, so the bell travels with the chat dot.
    const row = await api.get<Record<string, unknown>>('/api/notifications/unread/');
    return { messages: Number(row?.messages) || 0, notifications: Number(row?.unread) || 0 };
  },
};

export { mediaUrl };
