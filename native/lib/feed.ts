import { mediaUrl } from './api';

/**
 * Everything the home feed reads, shaped the way the site's lib/dto.ts shapes it.
 * The server answers in snake_case and its ids are numbers; the card wants one
 * object it can render without re-reading the row.
 */

export type ReactionKind = 'like' | 'love' | 'haha' | 'wow' | 'sad';

/** The five the site offers, in the order its tray paints them. */
export const REACTIONS: { kind: ReactionKind; emoji: string }[] = [
  { kind: 'like', emoji: '👍' },
  { kind: 'love', emoji: '❤️' },
  { kind: 'haha', emoji: '😂' },
  { kind: 'wow', emoji: '😮' },
  { kind: 'sad', emoji: '😢' },
];

const KINDS: ReactionKind[] = REACTIONS.map(r => r.kind);

/**
 * A list field read as a list.
 *
 * `row.media || []` covers a key the server left out but not a key it filled with an
 * object or a string, and a `.map` on that throws while the card is being painted. Every
 * mapping below asks this instead, so a differently shaped answer costs the one cell
 * rather than the feed.
 */
export const list = (raw: unknown): Record<string, unknown>[] =>
  (Array.isArray(raw) ? raw : []) as Record<string, unknown>[];

export const reactionEmoji = (kind: ReactionKind): string =>
  REACTIONS.find(r => r.kind === kind)?.emoji || '👍';

export const reactionKind = (raw: unknown): ReactionKind =>
  KINDS.indexOf(raw as ReactionKind) >= 0 ? (raw as ReactionKind) : 'like';

/** Ties break toward Like, the way the site's summary orders its chips. */
export const reactionRank = (kind: ReactionKind): number => {
  const at = KINDS.indexOf(kind);
  return at < 0 ? KINDS.length : at;
};

export const compact = (n: number): string => {
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '')}K`;
  return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The site's own stamp, copied word for word: the relative units stay English in
 * either language because that is what the site prints. Only the dated form
 * follows the reader's language, and here it is written out rather than through
 * toLocaleDateString, because a Hermes build ships without the Intl data a
 * locale argument needs.
 */
export const ago = (ms: number, lang: 'en' | 'ne'): string => {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

/** Devanagari digits, the way the site writes a count in Nepali. */
export const num = (n: number, lang: 'en' | 'ne'): string =>
  lang === 'ne' ? String(n).replace(/\d/g, d => '०१२३४५६७८९'[Number(d)]) : String(n);

/** The seed an avatar's colour is drawn from. */
export const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

export const initials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
};

export const fmtDur = (d?: number): string => {
  if (!d) return '';
  const s = Math.round(d);
  return `${Math.floor(s / 60)}:${`0${s % 60}`.slice(-2)}`;
};

/** One comment or message, measured the way the server measures it. */
export const WORD_LIMIT = 1000;
export const WORD_CHARS = 12000;

/**
 * The first `limit` words and nothing past them, so the box stops taking more
 * without ever showing a counter. A paste longer than the cap keeps its head.
 */
export const capWords = (value: string, limit = WORD_LIMIT): string => {
  const scan = /\S+/g;
  let end = value.length;
  for (let n = 0; n < limit; n += 1) {
    const word = scan.exec(value);
    if (word === null) return value;
    end = word.index + word[0].length;
  }
  return scan.exec(value) === null ? value : value.slice(0, end);
};

export interface MediaCell {
  id: number;
  kind: 'image' | 'video';
  src: string;
  duration?: number;
  width?: number;
  height?: number;
  position: number;
  likeCount?: number;
  commentCount?: number;
}

export interface NoticeRow {
  text: string;
  reason?: string;
  by?: string;
}

export interface Reactor {
  id: number;
  name: string;
  kind: ReactionKind;
  me: boolean;
}

export interface PromoLine {
  category?: string;
  ageMin?: number;
  ageMax?: number;
  country?: string;
  cities?: string[];
}

export interface Post {
  id: number;
  authorId: number;
  username: string;
  name: string;
  avatar?: string;
  verified: boolean;
  text: string;
  media: MediaCell[];
  ts: number;
  status: 'live' | 'hidden' | 'removed';
  audience: 'public' | 'followers';
  mood?: string;
  place?: string;
  activity?: 'profile' | 'cover';
  edited: boolean;
  likeCount: number;
  commentCount: number;
  shareCount: number;
  /** The reel shelf prints this on its tiles, the way the site's cell does. */
  views: number;
  reactionKinds: Partial<Record<ReactionKind, number>>;
  mediaKinds: Record<number, Partial<Record<ReactionKind, number>>>;
  people: Reactor[];
  myReaction?: ReactionKind;
  myMediaReactions: Record<number, ReactionKind>;
  notices: NoticeRow[];
  promoted: boolean;
  promoId?: number;
  promo?: PromoLine;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const int = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);

const kindMap = (row: unknown): Partial<Record<ReactionKind, number>> => {
  const out: Partial<Record<ReactionKind, number>> = {};
  if (row && typeof row === 'object') {
    for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
      if (KINDS.indexOf(k as ReactionKind) >= 0) out[k as ReactionKind] = int(v);
    }
  }
  return out;
};

const mediaMap = (row: unknown): Record<number, Partial<Record<ReactionKind, number>>> => {
  const out: Record<number, Partial<Record<ReactionKind, number>>> = {};
  if (row && typeof row === 'object') {
    for (const [position, kinds] of Object.entries(row as Record<string, unknown>)) {
      out[Number(position)] = kindMap(kinds);
    }
  }
  return out;
};

/** Sums a kind tally the way the card's own count does: every feeling, all at once. */
export const totalOf = (kinds: Partial<Record<ReactionKind, number>>): number =>
  Object.values(kinds || {}).reduce<number>((n, v) => n + (v || 0), 0);

/** The top three feelings on a row, count first then Like's own order. */
export const mixOf = (
  kinds: Partial<Record<ReactionKind, number>>,
  extra: Partial<Record<ReactionKind, number>>[] = [],
): ReactionKind[] => {
  const merged: Record<string, number> = {};
  for (const table of [kinds, ...extra]) {
    if (!table) continue;
    for (const [kind, n] of Object.entries(table)) {
      merged[kind] = (merged[kind] || 0) + (n || 0);
    }
  }
  return Object.entries(merged)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || reactionRank(a[0] as ReactionKind) - reactionRank(b[0] as ReactionKind))
    .slice(0, 3)
    .map(([kind]) => kind as ReactionKind);
};

export function mapPost(row: Record<string, unknown>): Post {
  const media: MediaCell[] = list(row.media).map((m, i) => ({
    id: int(m.id),
    kind: m.kind === 'video' ? 'video' : 'image',
    src: mediaUrl(str(m.url || m.file)) || '',
    duration: m.duration === undefined ? undefined : Number(m.duration) || undefined,
    width: m.width === undefined ? undefined : Number(m.width) || undefined,
    height: m.height === undefined ? undefined : Number(m.height) || undefined,
    position: m.position === undefined ? i : int(m.position),
    likeCount: m.like_count === undefined ? undefined : int(m.like_count),
    commentCount: m.comment_count === undefined ? undefined : int(m.comment_count),
  }));

  const myMedia: Record<number, ReactionKind> = {};
  for (const [position, kind] of Object.entries((row.my_media_reactions || {}) as Record<string, unknown>)) {
    if (!kind) continue;
    myMedia[Number(position)] = reactionKind(kind);
  }

  const promo = row.promo as Record<string, unknown> | undefined;

  return {
    id: int(row.id),
    authorId: int(row.author),
    username: str(row.author_username),
    name: str(row.author_name) || str(row.author_username),
    avatar: str(row.author_avatar_url) || undefined,
    verified: row.author_verified === true,
    text: str(row.text),
    media,
    ts: Date.parse(str(row.created_at)) || Date.now(),
    status: row.status === 'hidden' || row.status === 'removed' ? (row.status as 'hidden' | 'removed') : 'live',
    audience: row.audience === 'followers' ? 'followers' : 'public',
    mood: str(row.mood) || undefined,
    place: str(row.place) || undefined,
    activity: row.activity === 'profile' || row.activity === 'cover' ? (row.activity as 'profile' | 'cover') : undefined,
    edited: row.edited === true,
    // The number the row keeps for itself. It is not the sum of the kinds: a
    // reply and a word left on one picture both count, and a seat's own tap is
    // folded in server-side before this is read.
    likeCount: int(row.like_count),
    commentCount: int(row.comment_count),
    shareCount: int(row.share_count),
    views: int(row.views),
    reactionKinds: kindMap(row.reaction_kinds),
    mediaKinds: mediaMap(row.media_reaction_kinds),
    people: list(row.reaction_people).map(p => ({
      id: int(p.id),
      name: str(p.name),
      kind: reactionKind(p.kind),
      me: p.me === true,
    })),
    myReaction: row.my_reaction ? reactionKind(row.my_reaction) : undefined,
    myMediaReactions: myMedia,
    notices: list(row.notices).map(n => ({
      text: str(n.text),
      reason: str(n.reason) || undefined,
      by: str(n.by) || undefined,
    })),
    promoted: row.promoted === true,
    promoId: promo ? int(promo.id) : row.promo_id ? int(row.promo_id) : undefined,
    promo: promo
      ? {
        category: str(promo.category) || undefined,
        ageMin: promo.age_min === undefined ? undefined : int(promo.age_min),
        ageMax: promo.age_max === undefined ? undefined : int(promo.age_max),
        country: str(promo.country) || undefined,
        cities: Array.isArray(promo.cities) ? (promo.cities as unknown[]).map(s => str(s)) : [],
      }
      : undefined,
  };
}

/** The shelf the card builds: one picture whole, two side by side, up to a five stack. */
export const mosaicShape = (count: number): 'single' | 'two' | 'three' | 'four' | 'stack' => {
  if (count <= 1) return 'single';
  if (count === 2) return 'two';
  if (count === 3) return 'three';
  if (count === 4) return 'four';
  return 'stack';
};

/** The few fields a face in a list needs: the disc, the two lines under it. */
export interface Person {
  id: number;
  name: string;
  username: string;
  avatar?: string;
  verified: boolean;
  /** A private seat's follow button asks instead of following. */
  private?: boolean;
}

export function mapPerson(row: Record<string, unknown>): Person {
  return {
    id: int(row.id),
    name: str(row.name) || str(row.username),
    username: str(row.username),
    avatar: mediaUrl(str(row.avatar_url || row.avatar)) || undefined,
    verified: row.verified === true,
    private: row.is_private === true,
  };
}

export interface Comment {
  id: number;
  pid: number;
  parentId?: number;
  mediaIndex?: number;
  status: 'live' | 'hidden' | 'removed';
  text: string;
  ts: number;
  name: string;
  username: string;
  avatar?: string;
  verified: boolean;
  likeCount: number;
  replyCount: number;
  myReaction?: ReactionKind;
  mine: boolean;
  authorId: number;
  /** The post's own hand in the thread: the site paints a frosted chip on it. */
  isAuthor: boolean;
  notices: NoticeRow[];
}

export function mapComment(row: Record<string, unknown>, myId?: number): Comment {
  const author = (row.author || {}) as Record<string, unknown>;
  return {
    id: int(row.id),
    pid: int(row.post),
    parentId: row.parent ? int(row.parent) : undefined,
    mediaIndex: row.media_index === null || row.media_index === undefined
      ? undefined
      : Number(row.media_index) || 0,
    status: row.status === 'hidden' || row.status === 'removed' ? (row.status as 'hidden' | 'removed') : 'live',
    text: str(row.text),
    ts: Date.parse(str(row.created_at)) || Date.now(),
    name: str(row.author_name) || str(author.name) || str(author.username) || '',
    username: str(row.author_username) || str(author.username) || '',
    avatar: str(row.author_avatar_url) || str(author.avatar_url) || undefined,
    verified: row.author_verified === true || author.verified === true,
    likeCount: int(row.like_count),
    replyCount: int(row.reply_count),
    myReaction: row.my_reaction ? reactionKind(row.my_reaction) : undefined,
    mine: !!myId && int(row.author) === myId,
    authorId: int(row.author),
    isAuthor: row.is_post_author === true,
    notices: list(row.notices).map(n => ({
      text: str(n.text),
      reason: str(n.reason) || undefined,
      by: str(n.by) || undefined,
    })),
  };
}
