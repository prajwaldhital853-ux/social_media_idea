'use client';

import React, { createContext, useContext, useState, useEffect, useRef, useCallback, ReactNode, Dispatch, SetStateAction } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Database, Follow, User, Post, Comment, ThemeMode, ReactionKind, NotificationKind, FeatureFlags, Promotion, Message, CoinRequest, Notice, Group } from './types';
import { getDb, save, emptyDb } from './storage';
import { hydrateVideoSrcs } from './videoStore';
import { THEME_KEY, LANG_KEY, SOUND_KEY, uid, ageFromDob, reactionRank } from './utils';
import { I18N, TranslationKey } from './i18n';
import { api, API_ENABLED, ApiError, onWakeChange, primeSession } from './api';
import { merge as applyFragment, Fragment } from './store';
import { noteRoute } from './navStack';
import {
  idOf, at, mapComment, mapFollow, mapGroup, mapMe, mapMessage, mapNotices, mapNotification, mapPerson, mapPost, mapPromotion,
  mapReport, mapSettings, mediaPayload, profilePatch, reactionsOfPost, toPostPayload, toProfilePayload,
} from './dto';
import { bindListCache, coinRequestsFragment, dropListRow, forgetLists, groupInfoFragment, inboxFragment, inboxListDef, liftListRow, listingsFragment, notificationsFragment, promotionsFragment, postsFragment, pushListRow, refreshHeldLists, refreshList, refreshPullers, removeListRow, walletFragment } from './lists';
import { playChime } from './chime';
import { emitLive, onLive } from './live';
import { autoPush, disablePush, pushSupported } from './push';
import { bumpNew } from './newCount';

type Target = 'post' | 'comment' | 'media' | 'message';

/** The doors the Admin can shut, and what the member is told when one is shut. */
const OFF_KEYS = {
  marketplace: 'off_marketplace',
  video: 'off_video',
  wallet: 'off_wallet',
  messages: 'off_messages',
  promotion: 'off_promotion',
} as const;

export type FeatureName = keyof typeof OFF_KEYS;

export interface FeatureLock {
  msg: string;
  /** Spread onto the control, last: it stays visible, stops working, and says why. */
  props: {
    'aria-disabled'?: true;
    title?: string;
    onClick?: (event: { preventDefault(): void; stopPropagation(): void }) => void;
  };
}

interface AppContextType {
  db: Database;
  setDb: Dispatch<SetStateAction<Database>>;
  me: User | null;
  isAdmin: () => boolean;
  isStaff: () => boolean;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  feature: (key: keyof FeatureFlags) => boolean;
  /** Null when the feature is open; a message and the props that grey the control when not. */
  featureLock: (key: FeatureName) => FeatureLock | null;
  addPost: (post: Post) => Promise<Post>;
  updatePost: (id: string, updates: Partial<Post>) => Promise<void>;
  deletePost: (id: string) => Promise<void>;
  addComment: (comment: Comment) => Promise<Comment>;
  deleteComment: (id: string) => Promise<void>;
  toggleFollow: (targetId: string) => Promise<void>;
  isFollowing: (targetId: string) => boolean;
  followState: (targetId: string) => 'none' | 'pending' | 'following';
  /** A request from that account to follow me that is still waiting. */
  requestFrom: (targetId: string) => Follow | null;
  incomingRequests: () => Follow[];
  acceptRequest: (followerId: string) => Promise<void>;
  declineRequest: (followerId: string) => Promise<void>;
  /** Drop one accepted follower of mine, silently and without blocking. */
  removeFollower: (followerId: string) => Promise<void>;
  mutualIds: () => string[];
  /** One-way inbox band: the accepted follows, minus blocks. */
  followedIds: () => string[];
  react: (targetType: Target, targetId: string, kind: ReactionKind) => Promise<void>;
  myReaction: (targetType: Target, targetId: string) => ReactionKind | null;
  reactionCount: (targetType: Target, targetId: string) => number;
  reactionMix: (targetType: Target, targetId: string) => { kind: ReactionKind; n: number }[];
  reactionPeople: (postId: string) => { id: string; name: string; kind: ReactionKind; me: boolean }[];
  myPostReaction: (postId: string) => ReactionKind | null;
  toggleSave: (pid: string) => Promise<void>;
  isSaved: (pid: string) => boolean;
  sharePost: (pid: string, people?: string[]) => Promise<void>;
  /** The share button asks this before it opens. Null means go ahead; a string is what to say. */
  mayShare: (pid: string) => Promise<string | null>;
  /** One reel watched. Fire-and-forget: a refused counter must never spoil playback. */
  countView: (pid: string) => Promise<void>;
  blockUser: (targetId: string) => Promise<void>;
  unblockUser: (targetId: string) => Promise<void>;
  isBlocked: (targetId: string) => boolean;
  blockedIds: () => string[];
  toggleListingSave: (lid: string) => Promise<void>;
  isListingSaved: (lid: string) => boolean;
  notify: (uid: string, kind: NotificationKind, text: string, href?: string, actor?: string) => void;
  markAllRead: () => Promise<void>;
  markRead: (id: string) => Promise<void>;
  sendMessage: (to: string, text: string, promo?: string, replyTo?: string) => Promise<void>;
  editMessage: (id: string, text: string) => Promise<boolean>;
  deleteMessage: (id: string) => Promise<boolean>;
  deleteConversation: (to: string) => Promise<boolean>;
  markThreadRead: (username: string, opts?: { force?: boolean }) => Promise<void>;
  /** Rooms: one named crowd with its own door, its own mark and its own admin. */
  readGroup: (roomId: string) => Promise<Group | null>;
  createGroup: (name: string, memberIds: string[], text?: string, avatarUrl?: string) => Promise<Group | null>;
  sendGroupMessage: (roomId: string, text: string, replyTo?: string) => Promise<void>;
  markGroupRead: (roomId: string, opts?: { force?: boolean }) => Promise<void>;
  groupAdd: (roomId: string, memberIds: string[]) => Promise<boolean>;
  groupRemove: (roomId: string, memberId: string) => Promise<boolean>;
  groupTransfer: (roomId: string, memberId: string) => Promise<boolean>;
  groupLeave: (roomId: string) => Promise<boolean>;
  /** Take the room out of my column only; a word said inside brings it back. */
  groupHide: (roomId: string) => Promise<boolean>;
  /** End the room for everybody. The admin's door, and the server's to refuse. */
  groupDelete: (roomId: string) => Promise<boolean>;
  addReport: (type: 'post' | 'comment' | 'listing' | 'profile', targetId: string, reason: string, note: string) => Promise<void>;
  logAudit: (action: string, target: string, reason: string) => void;
  requestPromotion: (targetType: 'post' | 'listing', targetId: string, cfg: PromoConfig) => Promise<boolean>;
  cancelPromotion: (id: string) => Promise<void>;
  setPromotionStatus: (id: string, action: 'pause' | 'resume') => Promise<void>;
  updatePromotion: (id: string, patch: PromoTarget) => Promise<boolean>;
  activePromo: (targetType: 'post' | 'listing', targetId: string) => Promotion | undefined;
  openPromo: (targetType: 'post' | 'listing', targetId: string) => Promotion | undefined;
  promoLock: (targetType: 'post' | 'listing', targetId: string) => FeatureLock | null;
  suspensionLock: (kind: 'post' | 'listing' | 'comment', status?: string) => FeatureLock | null;
  pendingPromo: () => Promotion | undefined;
  promoEligible: (promo: Promotion) => boolean;
  trackPromo: (promoId: string, kind: 'click' | 'profile') => void;
  updateLang: (lang: 'en' | 'ne') => void;
  login: (userId: string) => void;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  /** The accounts this browser alone may be switched back to without a password. */
  saved: SavedAccount[];
  /** Ask the server who is still switchable here. Runs when the switcher opens. */
  refreshSaved: () => Promise<void>;
  /** Stand up a saved seat: no password, only the session this browser already holds. */
  switchAccount: (id: string) => Promise<AuthResult>;
  /** Take one account off this browser's switcher. */
  removeSaved: (id: string) => Promise<void>;
  theme: ThemeMode;
  toggleTheme: () => void;
  /** Whether a comment that lands on an open page is allowed to make a sound. */
  sound: boolean;
  toggleSound: () => void;
  drawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  composerPostId: string | null | undefined;
  openComposer: (postId?: string | null) => void;
  closeComposer: () => void;
  createChooserOpen: boolean;
  openCreateChooser: () => void;
  closeCreateChooser: () => void;
  /** Which home feed tab is showing. The top bar owns the buttons, the feed reads it. */
  feedTab: 'foryou' | 'following';
  setFeedTab: (tab: 'foryou' | 'following') => void;
  toast: string | null;
  showToast: (msg: string) => void;
  hideToast: () => void;
  /** A question the reader answers in the toast bar, never in the browser's dialog. */
  confirmBox: { text: string; onYes: () => void } | null;
  showConfirm: (text: string, onYes: () => void) => void;
  hideConfirm: () => void;
  /** Session bootstrap has finished (signed in or anonymous). */
  ready: boolean;
  /** The API did not answer and is being waited on — say so instead of spinning. */
  waking: boolean;
  /** True while the live Django API drives the cache. */
  serverMode: boolean;
  /** Re-pull /api/sync/: session, graph edges, saves, wallet and unread counters. */
  resync: () => Promise<void>;
  /** Apply a server fragment onto the cache without a round-trip. */
  merge: (frag: Fragment) => void;
  /** Email and a password, the only pair this server accepts. */
  signin: (email: string, password: string, cfToken?: string) => Promise<AuthResult>;
  signupAccount: (payload: SignupPayload) => Promise<AuthResult>;
  verifyCode: (challenge: string | number, code: string) => Promise<AuthResult>;
  resendCode: (challenge: string | number) => Promise<CodeResult>;
  googleSignIn: (token: { id_token: string }, cfToken?: string) => Promise<AuthResult>;
  /** Step one of a forgotten password: mail a code to the address. */
  requestPasswordReset: (email: string, cfToken?: string) => Promise<CodeResult>;
  /** Step two: the code alone, which buys the ticket the password is spent on. */
  verifyResetCode: (challenge: string | number, code: string) => Promise<AuthResult & { ticket?: string }>;
  /** Step three: the new password, for nobody but this address's owner. */
  confirmPasswordReset: (challenge: string | number, password: string, ticket: string, email?: string) => Promise<AuthResult>;
  updateProfile: (patch: Record<string, any>) => Promise<void>;
  /** Step one: the typed word goes to the server, which mails the code. */
  requestAccountDeletion: (confirm: string) => Promise<{ challenge?: number; detail?: string }>;
  /** Step two: the code deletes the account, its rows and its pictures. */
  confirmAccountDeletion: (challenge: number, code: string) => Promise<void>;
  loadPerson: (username: string) => Promise<PersonRead | null>;
  /** Pull one post or listing by id so a detail page opened cold still renders. */
  loadEntity: (kind: 'post' | 'listing', id: string) => Promise<'ok' | 'missing' | 'error'>;
}

/** What one `/api/profiles/<username>/` read answers: the person plus their totals. */
export interface PersonRead {
  person: User;
  stats: { posts: number; followers: number; following: number };
  locked: boolean;
}

export interface PromoConfig {
  packageId: string;
  category: string;
  ageMin: number;
  ageMax: number;
  country: string;
  cities: string[];
}

export interface PromoTarget {
  category?: string;
  ageMin?: number;
  ageMax?: number;
  country?: string;
  cities?: string[];
}

export interface SignupPayload {
  username: string;
  email: string;
  password: string;
  name: string;
  dob: string;
  country: string;
  province?: string;
  city?: string;
  /** The server-signed hand-off from the Google door; the raw google block is gone. */
  ticket?: string;
  /** The bot check's answer, when the server asks for one. Single use. */
  cf_token?: string;
}

/** One account this browser may be handed back to without a password. */
export interface SavedAccount {
  id: string;
  username: string;
  name: string;
  avatar: string;
  is_current: boolean;
}

export interface AuthResult {
  ok: boolean;
  status: number;
  user?: User;
  /** An email code must be confirmed before the session is usable. */
  challenge?: string;
  /** Seconds the challenge stays valid, so the UI can count it down. */
  expiresIn?: number;
  /** Seconds the server holds this address before it will carry another code. */
  resendIn?: number;
  emailHint?: string;
  newDevice?: boolean;
  /** Right password, address never confirmed: the code box is the way in. */
  emailNotVerified?: boolean;
  needsVerify?: boolean;
  needsSignup?: boolean;
  prefill?: { email: string; name: string; google_sub: string; ticket?: string };
  locked?: boolean;
  lockedUntil?: number;
  /** Seconds of cooloff left, counted on the server clock. */
  retryIn?: number;
  /** A lock closed more than the password box: 'email', 'ip' or 'device'. */
  banned?: boolean;
  banScope?: string;
  /** The account was made by Google and has no password to type. */
  googleOnly?: boolean;
  /** The seat is closed by staff, so no credential opens it. */
  suspended?: boolean;
  suspendedUntil?: number;
  permanent?: boolean;
  attemptsLeft?: number;
  detail?: string;
  errors?: Record<string, string[]>;
  /** The server's handle for a failed call. Quoting it finds the log line. */
  requestId?: string;
}

export interface CodeResult {
  challenge?: string;
  expiresIn?: number;
  detail?: string;
  error?: string;
  /** Seconds until another code can be asked for — the server's number, not a guess. */
  resendIn?: number;
  retryIn?: number;
}

/**
 * The inline script in layout.tsx already picked a theme before first paint;
 * this has to agree with it or hydration would flip the page back to light.
 * Desktop starts dark because that is the product's viewing mode, and a stored
 * choice always beats the default.
 */
function readTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(min-width: 1024px)').matches ? 'dark' : 'light';
}

/**
 * Move the number a post wears and the number each picture of it wears by the
 * rows that just arrived or left. A word written on one picture counts on the
 * post once and on that picture once, so both numbers have to follow the same
 * rows without the post tally doubling.
 */
function moveTally(post: Post, rows: Comment[], delta: 1 | -1): Post {
  const photos = new Map<number, number>();
  rows.forEach(row => {
    if (row.mediaIndex === undefined || row.mediaIndex === null) return;
    photos.set(row.mediaIndex, (photos.get(row.mediaIndex) ?? 0) + 1);
  });
  return {
    ...post,
    comments: Math.max(0, (post.comments ?? 0) + delta * rows.length),
    media: (post.media ?? []).map((m, i) => {
      const n = photos.get(i);
      return n ? { ...m, comments: Math.max(0, (m.comments ?? 0) + delta * n) } : m;
    }),
  };
}

const AppContext = createContext<AppContextType | undefined>(undefined);

/**
 * Take one withdrawn notice out of the cached rows it stood on.
 *
 * The console's retraction frame names the target and the notice and nothing else,
 * so the drop is keyed on both: a post and a comment can share a number, and a row
 * can carry two notices when only one of them was taken down. A row that ends with
 * nothing to say goes back to no banner at all, which is the shape a card the server
 * never spoke about arrives with.
 */
function dropNotice(db: Database, target: string, id: string, notice: string): Database {
  const strip = <T extends { id: string; notices?: Notice[] }>(rows: T[]): T[] => {
    if (!rows.some(row => row.id === id && row.notices?.some(n => n.id === notice))) return rows;
    return rows.map(row => {
      if (row.id !== id || !row.notices?.some(n => n.id === notice)) return row;
      const left = row.notices.filter(n => n.id !== notice);
      return { ...row, notices: left.length ? left : undefined };
    });
  };
  if (target === 'comment') return { ...db, comments: strip(db.comments) };
  if (target === 'listing') return { ...db, listings: strip(db.listings) };
  if (target === 'user') return { ...db, users: strip(db.users) };
  return { ...db, posts: strip(db.posts) };
}

/**
 * Put one notice the desk has just written onto the cached row it stands on.
 *
 * The mirror of the drop above, and it follows the same reading order: the newest
 * sentence is the one the banner shows first. A row that already carries it is left
 * alone, so a frame delivered twice cannot double the warning it just wrote.
 */
function putNotice(db: Database, target: string, id: string, notice: Notice): Database {
  const add = <T extends { id: string; notices?: Notice[] }>(rows: T[]): T[] => {
    if (!rows.some(row => row.id === id)) return rows;
    return rows.map(row => {
      if (row.id !== id || row.notices?.some(n => n.id === notice.id)) return row;
      return { ...row, notices: [notice, ...(row.notices || [])] };
    });
  };
  if (target === 'comment') return { ...db, comments: add(db.comments) };
  if (target === 'listing') return { ...db, listings: add(db.listings) };
  if (target === 'user') return { ...db, users: add(db.users) };
  return { ...db, posts: add(db.posts) };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [db, setDb] = useState<Database>(() => (API_ENABLED ? emptyDb() : getDb()));
  const [mounted, setMounted] = useState(false);
  const [ready, setReady] = useState(!API_ENABLED);
  const [waking, setWaking] = useState(false);
  const [serverMode, setServerMode] = useState(API_ENABLED);
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [sound, setSound] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [composerPostId, setComposerPostId] = useState<string | null | undefined>(undefined);
  const [createChooserOpen, setCreateChooserOpen] = useState(false);
  const [feedTab, setFeedTab] = useState<'foryou' | 'following'>('foryou');
  const [toast, setToast] = useState<string | null>(null);
  const [confirmBox, setConfirmBox] = useState<{ text: string; onYes: () => void } | null>(null);
  const [saved, setSaved] = useState<SavedAccount[]>([]);

  /** Async continuations read the cache through this ref, never a captured render. */
  const dbRef = useRef(db);
  dbRef.current = db;

  /**
   * Set the moment a sign-out starts and cleared only by a sign-in this person
   * asked for. A live badge poll, a focus re-pull or a socket event can land
   * while the logout request is still on the wire, and the server still holds
   * the old cookies at that instant: without this the answered sync writes the
   * session back and the login screen bounces to the feed a second later.
   */
  const signedOut = useRef(false);

  /** Stable identity: screens list it in an effect's deps to fetch once per subject. */
  const merge = useCallback((frag: Fragment) => setDb(cur => applyFragment(cur, frag)), []);

  useEffect(() => bindListCache(frag => setDb(cur => applyFragment(cur, frag))), []);

  useEffect(() => onWakeChange(setWaking), []);

  useEffect(() => {
    setDrawerOpen(false);
    noteRoute(pathname);
  }, [pathname]);

  useEffect(() => {
    // The right belongs to the browser, not the seat, so a visitor is asked the
    // moment the site opens instead of after they find a setting. A guest cannot
    // file an address yet; the next effect does that once they have a session.
    void autoPush();
  }, []);

  useEffect(() => {
    // Whoever signs in owns this browser's address for as long as the seat
    // lasts, and a browser that has never been asked is asked now rather than
    // whenever the member finds the switch in Settings. Both calls do nothing at
    // all to a member who has already said no.
    if (!API_ENABLED || !db.meId) return;
    void autoPush();
  }, [db.meId]);

  useEffect(() => {
    // A tapped notification is steered through the open tab, and a worker
    // cannot navigate a window it did not open — so the tab moves itself.
    if (!pushSupported()) return;
    const onMessage = (event: MessageEvent) => {
      const url = (event.data as { url?: unknown } | null)?.url;
      if (typeof url === 'string' && url.startsWith('/')) router.push(url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [router]);

  useEffect(() => {
    setMounted(true);
    const next = readTheme();
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    const storedLang = localStorage.getItem(LANG_KEY);
    if (storedLang === 'en' || storedLang === 'ne') setDb(prev => (prev.lang === storedLang ? prev : { ...prev, lang: storedLang }));
    // Nobody is asked about the chime, so the only answer that survives is the one this
    // browser was last told. Silence is the choice, never the accident: the default is
    // on because a sound nobody heard would be a feature nobody has.
    if (localStorage.getItem(SOUND_KEY) === 'off') setSound(false);
    if (API_ENABLED) {
      void bootstrap();
      return;
    }
    hydrateVideoSrcs(db).then(srcs => {
      if (!srcs.size) return;
      setDb(cur => ({
        ...cur,
        posts: cur.posts.map(p => ({
          ...p,
          media: (p.media || []).map(m => m.blobId && srcs.has(m.blobId) ? { ...m, src: srcs.get(m.blobId) } : m)
        }))
      }));
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (API_ENABLED) return;
    if (mounted && !save(db)) setToast('Device storage is full, the latest change may not persist.');
  }, [db, mounted]);

  useEffect(() => {
    if (!toast) return;
    const to = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(to);
  }, [toast]);

  const me = db.users.find(u => u.id === db.meId) || null;
  const isAuthenticated = !!me;
  const isAdmin = () => !!(me && (me.role === 'admin' || me.role === 'superadmin'));
  const isStaff = () => !!(me && me.role !== 'user');

  const t = (key: TranslationKey, vars?: Record<string, string | number>) => {
    let s: string = (I18N[db.lang] as Record<string, string>)[key] || (I18N.en as Record<string, string>)[key] || key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
    }
    return s;
  };

  const feature = (key: keyof FeatureFlags) => db.settings.features[key];

  const lastToastRef = useRef<{ msg: string; at: number } | null>(null);
  const showToast = (msg: string) => {
    // One action fires several calls and a stalled server fails them all, then
    // fails every retry. The same sentence twice inside one display window is
    // noise, not news — hold the standing toast instead of strobing the screen.
    const last = lastToastRef.current;
    if (last && last.msg === msg && Date.now() - last.at < 4500) return;
    lastToastRef.current = { msg, at: Date.now() };
    setToast(msg);
  };

  /**
   * A feature the Admin closed stays on the page. Removing it would leave a hole
   * in the chrome and teach nothing; a greyed control that answers "the admin
   * turned this off" is the same shape with the bite taken out. The server refuses
   * the write too, so this is courtesy, not the lock. A console edit of
   * `db.settings` gets a toast and a 409.
   */
  const featureLock = (key: FeatureName): FeatureLock | null => {
    // Only an explicit `false` closes a door. A settings blob cached before a
    // switch existed must not grey the feature out for the people holding it.
    if (db.settings.features[key] !== false) return null;
    const msg = t(OFF_KEYS[key]);
    return {
      msg,
      props: {
        'aria-disabled': true,
        title: msg,
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          showToast(msg);
        },
      },
    };
  };

  /**
   * A destructive action asks in the bar at the foot of the screen, not through
   * window.confirm: the browser's dialog is unstyled, blocks the whole page, and
   * on a phone names the origin instead of the thing being deleted.
   */
  const showConfirm = (text: string, onYes: () => void) => {
    // Both bars sit at the same spot, so a question takes the space over.
    setToast(null);
    setConfirmBox({ text, onYes });
  };
  const hideConfirm = () => setConfirmBox(null);
  const hideToast = () => setToast(null);

  /** Fresh signed-in user record, read at the moment an async continuation needs it. */
  const currentMe = (): User | null => {
    const id = dbRef.current.meId;
    return id ? dbRef.current.users.find(u => u.id === id) || null : null;
  };

  const usernameOf = (userId: string) => dbRef.current.users.find(u => u.id === userId)?.username;

  const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

  /** Write the one round-trip that hydrates session, graph, saves, promotions and counters. */
  const pullSession = async (): Promise<User | null> => {
    if (signedOut.current) return null;
    let payload: any;
    try {
      payload = await api.get<any>('/api/sync/');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setDb(prev => ({ ...prev, meId: null, unread: undefined }));
      }
      return null;
    }
    const self = mapMe(payload.me);
    const serverNow = at(payload.server_time);
    setDb(prev => ({
      ...applyFragment(prev, {
        // Self goes last: a thin person card invents account flags (twoStep,
        // emailVerified) that must never overwrite what the session really says.
        users: [...(payload.people || []).map(mapPerson), ...(payload.suggestions || []).map(mapPerson), self],
        follows: (payload.follows || []).map(mapFollow),
        saves: (payload.saves?.posts || []).map((pid: number) => ({ uid: self.id, pid: idOf(pid), ts: serverNow })),
        listingSaves: (payload.saves?.listings || []).map((lid: number) => ({ uid: self.id, lid: idOf(lid), ts: serverNow })),
        promotions: (payload.promotions || []).map(mapPromotion),
      }),
      meId: self.id,
      blocks: (payload.blocks || []).map(idOf),
      hiddenConversations: (payload.hidden_chats || []).map(idOf),
      settings: mapSettings(payload.config || prev.settings),
      unread: payload.unread,
      serverTime: serverNow,
    }));
    return self;
  };

  const resync = async () => {
    if (!API_ENABLED) return;
    await pullSession();
  };

  /**
   * Badges are the one thing that has to age in place: both counters are
   * re-pulled when the tab wakes and when the reader moves, not only at boot.
   *
   * The room tally rides along for the one arrival no message count can announce:
   * being added to a group sends no words, so a column that only moves when a number
   * of unread lines grows never learns the new door was put in it.
   */
  const roomsSeen = useRef<{ me: string; rooms: number }>({ me: '', rooms: -1 });
  /** True when this beat answers a different number of rooms than the last one for the
   *  same seat. A first read only records the tally: nothing has moved yet to chase. */
  const roomsHeld = (me: string, rooms: number) => {
    const seen = roomsSeen.current;
    roomsSeen.current = { me, rooms };
    return seen.me === me && seen.rooms >= 0 && seen.rooms !== rooms;
  };
  const pullBadges = useCallback(async () => {
    if (!API_ENABLED || !dbRef.current.meId) return;
    const before = dbRef.current.unread;
    const me = dbRef.current.meId;
    try {
      const row = await api.get<any>('/api/notifications/unread/');
      const next = { notifications: Number(row.unread) || 0, messages: Number(row.messages) || 0 };
      setDb(prev => (prev.meId ? { ...prev, unread: next } : prev));
      // A badge that grew means rows exist that no list has been told about. The
      // stream is the fast path for them, but a stream that is open and silent —
      // buffered by a proxy, refused by a WSGI worker — would otherwise leave the
      // reader staring at a number over an empty column.
      if (before && next.messages > before.messages) void refreshList('inbox', inboxListDef(me || ''));
      if (before && next.notifications > before.notifications) {
        void refreshList('notifications', { path: '/notifications/', frag: notificationsFragment });
      }
      // Either direction: a room added is a row to show, and one lost is a row to
      // take down. Held against the seat so a new sign-in gets one quiet read.
      const rooms = Number(row.rooms) || 0;
      if (roomsHeld(me, rooms)) void refreshList('inbox', inboxListDef(me || ''));
    } catch { /* a badge a beat behind is not worth interrupting anyone for */ }
  }, []);

  const selfId = db.meId;
  useEffect(() => {
    if (!serverMode || !selfId) return;
    void pullBadges();
    const timer = setInterval(() => void pullBadges(), 30000);
    const wake = () => { if (typeof document !== 'undefined' && document.visibilityState === 'visible') void pullBadges(); };
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [serverMode, selfId, pathname, pullBadges]);

  /**
   * The comment chime, and the rules about when a page is allowed to make a noise.
   *
   * Both the live line and the tray watch come through here, so the throttle, the mute
   * and the visibility test are written once. `sound` is read from a ref because the
   * stream is built one time per seat and never rebuilt when a preference changes —
   * a listener that closed over the old value would keep chiming for somebody who had
   * just asked for quiet.
   */
  const soundRef = useRef(sound);
  soundRef.current = sound;
  /** When this tab stopped being watchable, and when it started again. */
  const hiddenAt = useRef(0);
  const wokeAt = useRef(0);
  const lastChime = useRef(0);
  useEffect(() => {
    const fold = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now();
      else wokeAt.current = Date.now();
    };
    fold();
    document.addEventListener('visibilitychange', fold);
    return () => document.removeEventListener('visibilitychange', fold);
  }, []);

  const chimeNow = () => {
    if (!soundRef.current || document.visibilityState !== 'visible') return;
    // Two people answering at once is one event to the person reading it, and this is
    // what keeps the live line and the tray watch from saying the same thing twice.
    const now = Date.now();
    if (now - lastChime.current < 1200) return;
    lastChime.current = now;
    playChime();
  };

  /**
   * The bell's live line. Server-Sent Events push every new notification row;
   * when the stream dies three times in a row the hook drops to HTTP polling
   * with a growing interval, and keeps trying the stream again every minute.
   * Hidden tabs close the socket entirely — nothing ships while nobody watches.
   */
  useEffect(() => {
    if (!serverMode || !selfId) return;

    const POLL_BASE = 15000;
    // A polling seat is a seat whose live wire failed, and the poll carries the two
    // lists a reader stares at while they wait: the tray and the inbox. Let its
    // stride grow past a minute and a chat that arrived six minutes ago is still
    // "nothing new" on a screen that was open the whole time, which reads as the
    // site needing a manual refresh to tell the truth.
    const POLL_CAP = 60000;

    let es: EventSource | null = null;
    let errors = 0;
    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollDelay = POLL_BASE;
    let lastEsAttempt = 0;

    const absorb = (row: any) => {
      if (!row || row.recipient !== Number(selfId)) return;
      const mapped = mapNotification(row);
      setDb(prev => applyFragment(prev, notificationsFragment([row])));
      // The cache merges by id; the list's id order is what the popover renders.
      pushListRow('notifications', undefined, mapped.id);
      if (row.kind === 'message' && row.actor) {
        // The tray just announced a conversation. The column beside it has to
        // agree, including for a person never written to before, whose thread
        // did not exist when that column was last read. A word said in a room is
        // the room's row moving, not the speaker's: their private thread did not
        // change, and pushing it would open a chat nobody wrote in.
        //
        // The bell's own moment goes with the row, so the thread is at the head
        // the instant it is announced rather than when the re-read below answers.
        liftListRow('inbox', undefined,
          row.target_type === 'group' ? `g${idOf(row.target_id)}` : idOf(row.actor), mapped.ts);
        // Not gated on the route any more: the top-bar popover reads the same
        // list, so a thread that only refreshes while the reader is standing in
        // /messages never reaches anyone who is not already there.
        void refreshList('inbox', inboxListDef(selfId));
      }
      if (row.kind === 'group_added' || row.kind === 'group_removed' || row.kind === 'group_admin'
        || row.kind === 'group_deleted') {
        // A room the reader was just put in — or took out of, or handed over —
        // is a row of the column, and the bell is the only wire that says so.
        // A removal takes the row down with it: the door is shut, and an inbox
        // that kept offering it would only answer with a refusal on the tap.
        // A deletion goes further: the room's words are gone from the server, so
        // the cache lets them go too rather than holding a thread nobody can open.
        if (row.target_type === 'group') {
          const key = `g${idOf(row.target_id)}`;
          if (row.kind === 'group_removed' || row.kind === 'group_deleted') removeListRow('inbox', undefined, key);
          else pushListRow('inbox', undefined, key);
          if (row.kind === 'group_deleted') {
            setDb(prev => ({
              ...prev,
              groups: (prev.groups || []).filter(g => `g${g.id}` !== key),
              messages: prev.messages.filter(m => `g${m.room}` !== key),
            }));
          }
          void refreshList('inbox', inboxListDef(selfId));
        }
      }
      if (row.kind === 'comment' || row.kind === 'reply') chimeNow();
      if (row.kind === 'reaction' && row.target_id) {
        // The tally frame and this bell row ride the same wire, but only the row
        // replays after a reconnect: a seat that blinked at the wrong moment lost
        // the pulse forever and sat on yesterday's count until a manual reload.
        // The bell row names the same post, so it is the number's second chance.
        const target = String(row.target_id).split('#m')[0];
        if (target && dbRef.current.posts.some(x => x.id === target)) {
          api.get<any>(`/api/posts/${target}/`)
            .then(fresh => merge(postsFragment(currentMe()?.id || null)([fresh])))
            .catch(() => undefined);
        }
      }
      if (row.kind === 'follow_request' || row.kind === 'follow_accept') {
        // Asking and answering both move an edge the cache still holds in its
        // old shape. The requests panel and every follow button read that
        // cache, so the graph is re-pulled here instead of waiting for a
        // reload — a request that only exists on the server cannot be accepted.
        void pullSession();
      }
      void pullBadges();
    };

    /**
     * The pulses that ride the same stream beside the bell's rows: tallies,
     * balances, decisions, a post that just went live. Each one carries the
     * whole current state of the thing it names, so applying it is a patch of
     * absolute values — never an increment — and a repeated frame is harmless.
     * A row the cache does not hold is skipped: nothing mounted shows it, and
     * the list that owns it will read the truth when it is next pulled.
     */
    const pulse = (p: any) => {
      if (!p || !p.kind) return;
      if (p.kind === 'reaction') {
        if (p.target === 'comment') {
          setDb(prev => {
            const row = prev.comments.find(c => c.id === String(p.id));
            if (!row) return prev;
            return applyFragment(prev, {
              comments: [{ ...row, likes: Number(p.likes) || 0, reactionKinds: p.kinds || undefined }],
            });
          });
          return;
        }
        setDb(prev => {
          const post = prev.posts.find(x => x.id === String(p.post_id));
          if (!post) return prev;
          if (p.target === 'media') {
            const pos = Number(p.position);
            const media = post.media.map((m, i) =>
              i === pos ? { ...m, likes: Number(p.likes) || 0, reactionKinds: p.kinds || undefined } : m);
            return applyFragment(prev, { posts: [{ ...post, media }] });
          }
          return applyFragment(prev, { posts: [{ ...post, likes: Number(p.likes) || 0, reactionKinds: p.kinds || undefined }] });
        });
      } else if (p.kind === 'comment') {
        setDb(prev => {
          const post = prev.posts.find(x => x.id === String(p.post_id));
          if (!post) return prev;
          return applyFragment(prev, { posts: [{ ...post, comments: Number(p.comments) || 0 }] });
        });
      } else if (p.kind === 'coins') {
        setDb(prev => {
          const row = prev.users.find(u => u.id === prev.meId);
          if (!row) return prev;
          return applyFragment(prev, { saved: [{ ...row, coins: Math.round(Number(p.balance) || 0) }] } as any);
        });
        // The two wallet lists, not a key no screen mounts: the balance line and the
        // row that explains it are asked for in one breath, or a debit shows as a
        // number that moved with nothing behind it.
        void refreshList('wallet-ledger', { path: '/wallet/', frag: walletFragment(selfId) });
        void refreshList('coin-requests', { path: '/wallet/requests/list/', frag: coinRequestsFragment });
      } else if (p.kind === 'promotion') {
        setDb(prev => {
          const row = prev.promotions.find(x => x.id === String(p.id));
          if (!row) return prev;
          const starts = p.starts_at ? at(p.starts_at) : row.starts || 0;
          const ends = p.ends_at ? at(p.ends_at) : row.ends;
          return applyFragment(prev, { promotions: [{
            ...row,
            status: String(p.status || row.status) as Promotion['status'],
            starts,
            ends,
            // The approval is what takes the coins, and the clock the frame carries is
            // the line between "spent" and "quoted" — the same rule the DTO applies when
            // a page is first read, so a live decision costs the payer the same figure a
            // reload would have shown.
            coins: starts ? row.budget || 0 : 0,
          }] });
        });
        void refreshList('promotions', { path: '/promotions/', frag: promotionsFragment });
        void pullBadges();
      } else if (p.kind === 'promo_metric') {
        setDb(prev => {
          const row = prev.promotions.find(x => x.id === String(p.id));
          if (!row) return prev;
          return applyFragment(prev, { promotions: [{
            ...row,
            impressions: Number(p.impressions) || 0,
            clicks: Number(p.clicks) || 0,
            profileVisits: Number(p.profile_visits) || 0,
            messages: Number(p.messages) || 0,
            reach: Number(p.reach) || 0,
            // A rate the server could not divide arrives as nothing, and nothing is
            // what stays on the screen — a 0 here would read as a campaign nobody
            // answered rather than one that has not happened enough to divide.
            cpm: p.cpm ?? null, cpr: p.cpr ?? null,
            conversionRate: p.conversion_rate ?? null,
            engagementRate: p.engagement_rate ?? null,
            quality: p.quality ?? null,
          }] });
        });
      } else if (p.kind === 'warning') {
        void pullBadges();
        void pullSession();
      } else if (p.kind === 'notice_new') {
        // The desk wrote a sentence over content this seat may already be looking at.
        // The frame carries the words because the banner under the card needs them,
        // and it reaches only the seats allowed to read them: a public notice goes to
        // the site, a private one down the single account it was written for.
        const id = String(p.id || '');
        const written = mapNotices([p.notice]);
        if (!id || !written || !written.length) return;
        setDb(prev => putNotice(prev, String(p.target || ''), id, written[0]));
        if (p.about && currentMe()?.username === p.about) void pullBadges();
      } else if (p.kind === 'notice_gone') {
        // The console took a public notice down. The email and the bell line say so
        // already; this is the frame that takes the banner off the card it was
        // standing on, so the site stops contradicting the retraction it announced.
        const id = String(p.id || '');
        const notice = String(p.notice || '');
        if (!id || !notice) return;
        setDb(prev => dropNotice(prev, String(p.target || ''), id, notice));
      } else if (p.kind === 'post_new') {
        // The badge counts arrivals from someone else's pen; my own publish is
        // already on screen and asks for no counter.
        if (!(p.author && currentMe()?.username === p.author)) {
          bumpNew(p.video ? 'reels' : 'feed');
          emitLive(p);
        }
      } else if (p.kind === 'post_gone') {
        // The author deleted it somewhere else: every list this seat holds loses
        // the row, and the cache under it goes with the id, so no screen can
        // keep showing a card the server no longer serves.
        const id = String(p.id || '');
        if (!id) return;
        dropListRow(id);
        setDb(prev => ({
          ...prev,
          posts: prev.posts.filter(x => x.id !== id),
          comments: prev.comments.filter(c => c.pid !== id),
          reactions: prev.reactions.filter(r => !(r.targetId === id || r.targetId.startsWith(`${id}#m`))),
          saves: prev.saves.filter(s => s.pid !== id),
        }));
        bumpStats(typeof p.author === 'string' ? p.author : undefined, 'posts', -1);
      } else if (p.kind === 'post_changed') {
        // An edit on another device or by the author's own hand: only a row this
        // seat is already holding is worth one refetch, read through the same
        // visibility-checked detail door the post page uses.
        const id = String(p.id || '');
        if (!id || !dbRef.current.posts.some(x => x.id === id)) return;
        api.get<any>(`/api/posts/${id}/`)
          .then(row => merge(postsFragment(currentMe()?.id || null)([row])))
          .catch(() => undefined);
      } else if (p.kind === 'listing_new') {
        // Someone listed something: the marketplace page re-reads page one so a
        // fresh row lands at the top without a reload.
        void refreshList('market', { path: '/marketplace/', frag: listingsFragment });
      } else if (p.kind === 'listing_changed') {
        const id = String(p.id || '');
        if (!id || !dbRef.current.listings.some(x => x.id === id)) return;
        api.get<any>(`/api/marketplace/${id}/`)
          .then(row => merge(listingsFragment([row])))
          .catch(() => undefined);
      } else if (p.kind === 'listing_gone') {
        const id = String(p.id || '');
        if (!id) return;
        dropListRow(id);
        setDb(prev => ({
          ...prev,
          listings: prev.listings.filter(x => x.id !== id),
          listingSaves: (prev.listingSaves || []).filter(s => s.lid !== id),
        }));
      } else if (p.kind === 'person_stats') {
        // Absolute counts, never deltas: whoever last touched the edge sends
        // the whole truth, so a repeated frame cannot double-count.
        const key = String(p.username || '').toLowerCase();
        if (!key) return;
        setDb(prev => {
          const cur = prev.personStats?.[key] || { posts: 0, followers: 0, following: 0 };
          return {
            ...prev,
            personStats: {
              ...(prev.personStats || {}),
              [key]: {
                posts: cur.posts,
                followers: Number(p.followers ?? cur.followers),
                following: Number(p.following ?? cur.following),
              },
            },
          };
        });
      } else if (p.kind === 'coin_decision') {
        const id = String(p.id || '');
        if (!id) return;
        setDb(prev => ({
          ...prev,
          coinRequests: prev.coinRequests.map(r => (r.id === id ? { ...r, status: String(p.status || r.status) as CoinRequest['status'] } : r)),
        }));
        // A paid refund takes coins back the same way an approval adds them, and the
        // balance line is read from the member's own row, so the number the wire
        // carried has to land there or the wallet shows money that has gone.
        if (p.balance !== undefined && p.balance !== null) {
          setDb(prev => {
            const row = prev.users.find(u => u.id === prev.meId);
            if (!row) return prev;
            return applyFragment(prev, { saved: [{ ...row, coins: Math.round(Number(p.balance) || 0) }] } as any);
          });
        }
        void refreshList('coin-requests', { path: '/wallet/requests/list/', frag: coinRequestsFragment });
        // 'wallet-ledger' is the key the money rows are actually mounted under, and a
        // refund that was just paid is a ledger row as much as a status change.
        void refreshList('wallet-ledger', { path: '/wallet/', frag: walletFragment(selfId) });
      }
    };

    const refreshPage = () => {
      void pullBadges();
      // refreshList, not a bare fetch: the popover renders the list's id order,
      // so the state has to be refilled, not just the cache beneath it.
      void refreshList('notifications', { path: '/notifications/', frag: notificationsFragment });
      // The stream is the fast path for a new thread, but a stream that never
      // opens — a WSGI worker refusing it, a proxy buffering it — must not also
      // cost the reader the message itself. The fallback poll carries both lists.
      void refreshList('inbox', inboxListDef(selfId));
      // The stream path re-pulls the graph when a follow row lands; the poll
      // path must answer to the same rule, or a request that arrived while the
      // stream was down announces itself without the Confirm/No buttons — the
      // edge only reaches the cache through the session.
      void pullSession();
    };

    const pollTick = () => {
      if (stopped || document.visibilityState !== 'visible') return;
      refreshPage();
      pollDelay = Math.min(pollDelay * 2, POLL_CAP);
      pollTimer = setTimeout(pollTick, pollDelay);
      // The stream gets another chance while the polls carry on.
      if (Date.now() - lastEsAttempt > 60000) open();
    };

    const startPolling = () => {
      if (pollTimer || stopped) return;
      pollDelay = POLL_BASE;
      pollTimer = setTimeout(pollTick, 0);
    };

    const stopPolling = () => {
      if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    };

    const open = () => {
      if (stopped || es || document.visibilityState !== 'visible') return;
      lastEsAttempt = Date.now();
      const source = new EventSource('/api/notifications/stream/');
      es = source;
      source.addEventListener('open', () => { errors = 0; stopPolling(); });
      source.addEventListener('notification', ev => absorb(JSON.parse((ev as MessageEvent).data)));
      source.addEventListener('pulse', ev => pulse(JSON.parse((ev as MessageEvent).data)));
      source.addEventListener('error', () => {
        errors += 1;
        if (errors >= 3 && es === source) {
          source.close();
          es = null;
          startPolling();
        }
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (es) { es.close(); es = null; }
        stopPolling();
        return;
      }
      // The seat first, then the reads. Coming back to a tab that went quiet is the one
      // moment every call in the burst is certain to be answered with a 401 and made
      // twice over, and a person standing at a button should not pay for that.
      //
      // But the re-read happens whether or not the seat answers. A `primeSession` that
      // rejected used to end the chain here, and with it `open()`: the wire stayed shut,
      // so every tally that moved after the tab woke went unseen until a manual reload —
      // which is the "live updates stopped after a few minutes" the reader feels.
      void primeSession().catch(() => undefined).then(() => {
        if (document.visibilityState !== 'visible') return;
        void pullBadges();
        refreshPage();
        open();
        // The stream was shut for the whole of the sleep and no frame is replayed when it
        // reopens, so the rows on the page are the ones the reader left behind. Every
        // list this screen holds is re-pulled from page one, the same way the pull to
        // refresh does it: a like or a comment that landed in the meantime arrives as a
        // number, not only as a row. However short the sleep was, this is what runs —
        // except for the lists a screen asks to sleep through, which answer `true` below
        // and are left exactly as the reader left them.
        void Promise.all([refreshHeldLists(true), refreshPullers(true)]).catch(() => undefined);
      });
    };

    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      if (es) es.close();
      stopPolling();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [serverMode, selfId]);

  /**
   * The tray is watched beside the live line, because the tray fills three ways — the
   * stream, the fallback poll, and the refresh that runs the moment a tab wakes — and a
   * sound hung off one of them would go quiet for a comment that arrived by another.
   * The stream already spoke for its own rows, so what this catches is a comment that
   * reached the page by the slower doors.
   */
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!serverMode || !selfId) { heard.current = null; return; }
    const rows = db.notifications;
    if (!heard.current) {
      // The first fill is history. Nobody was watching when any of it was written, and
      // a page that greeted every unread row with a chime would be muted by lunchtime.
      if (rows.length) heard.current = new Set(rows.map(n => n.id));
      return;
    }
    const seen = heard.current;
    const fresh = rows.filter(n => !seen.has(n.id));
    if (!fresh.length) return;
    fresh.forEach(n => seen.add(n.id));
    const now = Date.now();
    // A tab that closed its stream while it was covered reopens it and gets one burst of
    // everything written in its absence. Stepping away for a moment is still worth
    // hearing about; an hour is a backlog, and a page that rings on a backlog is a page
    // that gets muted. Only a catch-up right after the return is judged this way.
    if (now - wokeAt.current < 8000 && wokeAt.current - hiddenAt.current > 120000) return;
    if (!fresh.some(n => n.kind === 'comment')) return;
    chimeNow();
  }, [serverMode, selfId, db.notifications]);

  async function bootstrap() {
    try {
      const meta = await api.get<any>('/api/meta/');
      setDb(cur => ({ ...cur, settings: mapSettings(meta) }));
    } catch { /* keep the shipped defaults */ }
    try {
      const session = await api.get<any>('/api/auth/me/');
      setDb(cur => ({ ...cur, meId: idOf(session.id) }));
      await pullSession();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setDb(cur => ({ ...cur, meId: null }));
    } finally {
      setReady(true);
    }
  }

  const authResult = (err: unknown): AuthResult => {
    if (err instanceof ApiError) {
      return {
        ok: false,
        status: err.status,
        detail: err.message,
        errors: err.fieldErrors,
        requestId: err.requestId || undefined,
        challenge: err.data?.challenge ? idOf(err.data.challenge) : undefined,
        expiresIn: err.data?.expires_in ? Number(err.data.expires_in) : undefined,
        resendIn: err.data?.resend_in === undefined ? undefined : Number(err.data.resend_in),
        emailHint: err.data?.email_hint,
        newDevice: !!err.data?.new_device,
        emailNotVerified: !!err.data?.email_not_verified,
        locked: !!err.data?.locked,
        lockedUntil: at(err.data?.locked_until),
        retryIn: err.data?.retry_in === undefined ? undefined : Number(err.data.retry_in),
        banned: !!err.data?.banned,
        banScope: err.data?.scope || undefined,
        googleOnly: !!err.data?.google_only,
        suspended: !!err.data?.suspended,
        suspendedUntil: at(err.data?.suspended_until),
        permanent: !!err.data?.permanent,
        attemptsLeft: err.data?.attempts_left,
      };
    }
    return { ok: false, status: 0, detail: 'Cannot reach the server. Check your connection.' };
  };

  /**
   * A 200/201 with a `user` block means cookies are set and the session is live;
   * a 202 carries only a challenge, so the cache must not be touched yet.
   */
  const finishAuth = async (data: any): Promise<AuthResult> => {
    setServerMode(true);
    const challenge = data?.challenge ? idOf(data.challenge) : undefined;
    const expiresIn = data?.expires_in ? Number(data.expires_in) : undefined;
    const resendIn = data?.resend_in === undefined ? undefined : Number(data.resend_in);
    if (!data?.user) {
      return { ok: true, status: 200, challenge, expiresIn, resendIn, emailHint: data?.email_hint, newDevice: !!data?.new_device };
    }
    // A sign-in the person just completed is the only thing that reopens the
    // cache after a sign-out, and it has to be reopened before the session is
    // read back, or this very request would be the one holding it shut.
    signedOut.current = false;
    const user = await pullSession();
    setReady(true);
    // A sign-in is the one moment the roster gains a row, so the switcher reads
    // the list the server just wrote instead of waiting for the next page load.
    void refreshSaved();
    return {
      ok: true,
      status: 200,
      user: user || undefined,
      challenge,
      expiresIn,
      emailHint: data.email_hint,
      newDevice: !!data.new_device,
      needsVerify: !!challenge,
    };
  };

  const codeResult = (data: any, err?: unknown): CodeResult => {
    if (err) {
      const body = err instanceof ApiError ? err.data : null;
      return {
        error: errText(err, 'That request failed. Try again.'),
        resendIn: body?.resend_in === undefined ? undefined : Number(body.resend_in),
        retryIn: body?.retry_in === undefined ? undefined : Number(body.retry_in),
      };
    }
    return {
      challenge: data?.challenge ? idOf(data.challenge) : undefined,
      expiresIn: data?.expires_in ? Number(data.expires_in) : undefined,
      detail: data?.detail,
      resendIn: data?.resend_in === undefined ? undefined : Number(data.resend_in),
      retryIn: data?.retry_in === undefined ? undefined : Number(data.retry_in),
    };
  };

  const signin = async (email: string, password: string, cfToken = ''): Promise<AuthResult> => {
    try {
      return await finishAuth(await api.post(
        '/api/auth/login/', { email, password, device_id: api.deviceId(), cf_token: cfToken }));
    } catch (err) {
      return authResult(err);
    }
  };

  const signupAccount = async (payload: SignupPayload): Promise<AuthResult> => {
    try {
      return await finishAuth(await api.post('/api/auth/signup/', { ...payload, device_id: api.deviceId() }));
    } catch (err) {
      return authResult(err);
    }
  };

  /** Both purposes confirm through the same endpoint; the server knows which code this is. */
  const verifyCode = async (challenge: string | number, code: string): Promise<AuthResult> => {
    try {
      return await finishAuth(await api.post('/api/auth/otp/', { challenge, code, device_id: api.deviceId() }));
    } catch (err) {
      return authResult(err);
    }
  };

  const resendCode = async (challenge: string | number) => {
    try {
      return codeResult(await api.post('/api/auth/otp/resend/', { challenge, device_id: api.deviceId() }));
    } catch (err) {
      return codeResult(null, err);
    }
  };

  const googleSignIn = async (token: { id_token: string }, cfToken = ''): Promise<AuthResult> => {
    try {
      const data = await api.post('/api/auth/google/', {
        ...token, cf_token: cfToken, device_id: api.deviceId(),
      });
      if (data?.needs_signup) {
        return { ok: false, status: 200, needsSignup: true, prefill: data.prefill, detail: data.detail };
      }
      return await finishAuth(data);
    } catch (err) {
      return authResult(err);
    }
  };

  /** Step one of a reset: the address in, a challenge back. Never says whether it exists. */
  const requestPasswordReset = async (email: string, cfToken = ''): Promise<CodeResult> => {
    try {
      return codeResult(await api.post(
        '/api/auth/reset/', { email, device_id: api.deviceId(), cf_token: cfToken }));
    } catch (err) {
      return codeResult(null, err);
    }
  };

  /** Step two: the code on its own. A right code buys a ticket, not a session. */
  const verifyResetCode = async (
    challenge: string | number, code: string,
  ): Promise<AuthResult & { ticket?: string }> => {
    try {
      const data = await api.post('/api/auth/reset/verify/', { challenge, code, device_id: api.deviceId() });
      return { ok: true, status: 200, detail: data?.detail, ticket: data?.ticket };
    } catch (err) {
      return authResult(err);
    }
  };

  /** Step three: the new password, spent against the ticket the code earned. */
  const confirmPasswordReset = async (
    challenge: string | number, password: string, ticket: string, email = '',
  ): Promise<AuthResult> => {
    try {
      const data = await api.post('/api/auth/reset/confirm/', {
        challenge, password, ticket, email, device_id: api.deviceId(),
      });
      return { ok: true, status: 200, detail: data?.detail };
    } catch (err) {
      return authResult(err);
    }
  };

  const logout = async () => {
    signedOut.current = true;
    setDb(prev => ({ ...prev, meId: null, unread: undefined }));
    setDrawerOpen(false);
    setSaved([]);
    forgetLists();
    if (!API_ENABLED) return;
    // Signing out is the end of this browser's claim on the account's news.
    void disablePush();
    try {
      await api.post('/api/auth/logout/', {});
    } catch { /* the cookie is already cleared */ }
    router.push('/login');
  };

  /**
   * Who this browser may stand a seat up for again. The server decides: it drops
   * any account whose session ended, so signing out, an admin lock or an expiry
   * removes the shortcut by itself and this list can never outlive a login.
   */
  const refreshSaved = useCallback(async () => {
    if (!API_ENABLED) return;
    try {
      const data = await api.get<any>('/api/auth/saved/');
      setSaved(((data?.accounts || []) as any[]).map(row => ({
        id: idOf(row.id),
        username: row.username || '',
        name: row.name || row.username || '',
        avatar: row.avatar || '',
        is_current: !!row.is_current,
      })));
    } catch { /* no roster is the honest answer, not an empty one */ }
  }, []);

  /**
   * Hand the browser back to an account it already signed into. The only thing
   * spent is the session this browser holds, and the cache is wiped first: the
   * feed, the chats and the wallet on screen belong to the person leaving, and
   * showing them to the person arriving is the real risk a switcher carries.
   */
  const switchAccount = async (id: string): Promise<AuthResult> => {
    if (!API_ENABLED) return { ok: false, status: 0, detail: 'Local accounts are kept in this browser only.' };
    try {
      const data = await api.post(`/api/auth/saved/${id}/switch/`, {});
      setDb(prev => ({
        ...emptyDb(),
        lang: prev.lang,
        users: prev.users,
        settings: prev.settings,
      }));
      setDrawerOpen(false);
      forgetLists();
      const result = await finishAuth(data);
      router.push('/');
      return result;
    } catch (err) {
      const failure = authResult(err);
      if (failure.status === 404 || failure.status === 410) void refreshSaved();
      return failure;
    }
  };

  const removeSaved = async (id: string) => {
    setSaved(prev => prev.filter(row => row.id !== id));
    if (!API_ENABLED) return;
    try {
      await api.del(`/api/auth/saved/${id}/`);
    } catch (err) {
      void refreshSaved();
      showToast(errText(err, 'The account could not be removed.'));
    }
  };

  const updateProfile = async (patch: Record<string, any>) => {
    const self = currentMe();
    if (!self) return;
    // Demo builds have no server to call, so the cache is the source of truth — and
    // a new photo is still announced as a post, the way the API would do it.
    if (!API_ENABLED) {
      const now = Date.now();
      const changed: Array<'profile' | 'cover'> = [];
      if (patch.avatar && patch.avatar !== self.avatar) changed.push('profile');
      if (patch.cover && patch.cover !== self.cover) changed.push('cover');
      const notes: Post[] = changed.map((activity, i) => ({
        id: uid(),
        uid: self.id,
        text: '',
        media: [{ type: 'image', src: activity === 'profile' ? patch.avatar : patch.cover }],
        ts: now + i,
        status: 'live',
        activity,
      }));
      setDb(prev => ({
        ...prev,
        users: prev.users.map(u => u.id === self.id ? { ...u, ...patch } : u),
        posts: [...notes, ...prev.posts],
      }));
      return;
    }
    const data = await api.patch<any>(`/api/profiles/${self.username}/`, toProfilePayload(patch));
    merge({ saved: [{ ...self, ...profilePatch(data) }] });
    // A changed photo or banner is announced by a post the server just created,
    // so the lists that already hold a page of this author have to be re-read —
    // and a removed one has to be re-read for the same reason, the cached cards
    // still carry the picture that is no longer there.
    if ((patch.avatar !== undefined && patch.avatar !== self.avatar)
      || (patch.cover !== undefined && patch.cover !== self.cover)) {
      forgetLists('feed');
      forgetLists('profile-posts');
      forgetLists('profile-photos');
      forgetLists('profile-reels');
    }
  };

  const requestAccountDeletion = async (confirm: string) => {
    if (!API_ENABLED) return { detail: 'Local accounts are kept in this browser only.' };
    return api.post<{ challenge?: number; detail?: string }>('/api/auth/delete/request/', { confirm });
  };

  const confirmAccountDeletion = async (challenge: number, code: string) => {
    const self = currentMe();
    if (API_ENABLED) {
      await api.post('/api/auth/delete/confirm/', { challenge, code });
    } else if (self) {
      // No server to ask: forget the account and everything this browser kept.
      setDb(prev => ({
        ...prev,
        meId: null,
        users: prev.users.filter(u => u.id !== self.id),
        posts: prev.posts.filter(p => p.uid !== self.id),
        comments: prev.comments.filter(c => c.uid !== self.id),
        follows: prev.follows.filter(f => f.follower !== self.id && f.following !== self.id),
        unread: undefined,
      }));
    }
    setDb(prev => ({ ...prev, meId: null, unread: undefined }));
    setDrawerOpen(false);
    forgetLists();
    router.push('/');
    showToast(t('accountDeleted'));
  };

  /**
   * One profile read gives a screen both the person and their real totals —
   * the counts live on the profile row, so no list has to be paged to count it.
   * A 404 (or any failure) reads as "no such person" and the screen says so.
   */
  const loadPerson = useCallback(async (username: string): Promise<PersonRead | null> => {
    if (!API_ENABLED || !username) return null;
    try {
      const row = await api.get<any>(`/api/profiles/${username}/`);
      const person = mapPerson(row);
      merge({ users: [person] });
      const stats = {
        posts: Number(row.posts) || 0,
        followers: Number(row.followers) || 0,
        following: Number(row.following) || 0,
      };
      // The card's totals live here, so writes this seat makes between visits
      // can move the number on screen without waiting on another round-trip.
      setDb(prev => ({
        ...prev,
        personStats: { ...(prev.personStats || {}), [username.toLowerCase()]: stats },
      }));
      return { person, stats, locked: !!row.locked };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }, [merge]);

  /**
   * One row by primary key, for a screen opened straight from a link. A 404 or
   * a 403 is the server saying this row is not for this viewer's eyes; anything
   * else is the network, and the screen offers a retry rather than a false "gone".
   */
  const loadEntity = useCallback(async (kind: 'post' | 'listing', id: string): Promise<'ok' | 'missing' | 'error'> => {
    if (!API_ENABLED || !id) return 'error';
    try {
      const row = await api.get<any>(kind === 'post' ? `/api/posts/${id}/` : `/api/marketplace/${id}/`);
      merge(kind === 'post' ? postsFragment(currentMe()?.id || null)([row]) : listingsFragment([row]));
      return 'ok';
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401)) return 'missing';
      return 'error';
    }
  }, [merge]);

  /** Server aggregates move by hand so the UI answers instantly; pages re-read them anyway. */
  const bumpCount = (targetType: Target, targetId: string, delta: number) => {
    if (!delta) return;
    setDb(prev => {
      if (targetType === 'comment') {
        return { ...prev, comments: prev.comments.map(c => (c.id === targetId ? { ...c, likes: (c.likes ?? 0) + delta } : c)) };
      }
      if (targetType === 'media') {
        const [postId, position] = targetId.split('#m');
        return {
          ...prev,
          posts: prev.posts.map(p => (p.id === postId
            ? { ...p, media: p.media.map((m, i) => (i === Number(position) ? { ...m, likes: (m.likes ?? 0) + delta } : m)) }
            : p))
        };
      }
      return { ...prev, posts: prev.posts.map(p => (p.id === targetId ? { ...p, likes: (p.likes ?? 0) + delta } : p)) };
    });
  };

  /** Keep the per-kind maps in step with the totals so the emoji mix moves with the tap. */
  const bumpKinds = (targetType: Target, targetId: string, removed: ReactionKind | null, added: ReactionKind | null) => {
    if (targetType === 'message' || (!removed && !added)) return;
    const adjust = (map?: Record<string, number>) => {
      const next = { ...(map || {}) };
      if (removed) {
        const left = (next[removed] || 0) - 1;
        if (left > 0) next[removed] = left; else delete next[removed];
      }
      if (added) next[added] = (next[added] || 0) + 1;
      return next;
    };
    setDb(prev => {
      if (targetType === 'comment') {
        return { ...prev, comments: prev.comments.map(c => (c.id === targetId ? { ...c, reactionKinds: adjust(c.reactionKinds) } : c)) };
      }
      if (targetType === 'media') {
        const [postId, position] = targetId.split('#m');
        return { ...prev, posts: prev.posts.map(p => (p.id === postId
          ? { ...p, media: p.media.map((m, i) => (i === Number(position) ? { ...m, reactionKinds: adjust(m.reactionKinds) } : m)) }
          : p)) };
      }
      return { ...prev, posts: prev.posts.map(p => (p.id === targetId ? { ...p, reactionKinds: adjust(p.reactionKinds) } : p)) };
    });
  };

  /**
   * The profile card reads its totals from this store, so a write this seat
   * just made moves the number the visitor is looking at; the next profile
   * visit re-reads the truth anyway. No entry means that card was never opened
   * here, and the bump can wait for that visit.
   */
  const bumpStats = (username: string | undefined, field: 'posts' | 'followers' | 'following', delta: number) => {
    if (!API_ENABLED || !username || !delta) return;
    const key = username.toLowerCase();
    setDb(prev => {
      const cur = prev.personStats?.[key];
      if (!cur) return prev;
      return {
        ...prev,
        personStats: { ...prev.personStats!, [key]: { ...cur, [field]: Math.max(0, cur[field] + delta) } },
      };
    });
  };

  const addPost = async (post: Post): Promise<Post> => {
    if (!API_ENABLED) {
      setDb(prev => ({ ...prev, posts: [post, ...prev.posts] }));
      return post;
    }
    const self = currentMe();
    const row = await api.post<any>('/api/posts/', toPostPayload(post));
    const saved = mapPost(row);
    merge({
      posts: [saved],
      reactions: reactionsOfPost(row, self ? self.id : saved.uid),
    });
    // Every list this seat is already reading that could hold the new row gets
    // the id at once — the feed and my profile move with the publish ring still
    // on screen. Lists nobody is reading no-op, and the next visit re-pulls.
    pushListRow('feed', undefined, saved.id);
    pushListRow('feed', { following: 1 }, saved.id);
    const mine = self?.username;
    if (mine) {
      pushListRow('profile-posts', { author: mine }, saved.id);
      pushListRow('profile-photos', { author: mine, media: 'image' }, saved.id);
      const reels = saved.media.some(m => m.type === 'video');
      if (reels) {
        pushListRow('profile-reels', { author: mine, media: 'video' }, saved.id);
        pushListRow('profile-reels', { author: mine, media: 'video', order: 'views' }, saved.id);
        pushListRow('profile-reels', { author: mine, media: 'video', order: 'oldest' }, saved.id);
      }
      bumpStats(mine, 'posts', 1);
    }
    return { ...saved, kind: post.kind };
  };

  const updatePost = async (id: string, updates: Partial<Post>) => {
    // Asked before the row is rewritten on screen: a campaign is still buying reach
    // for what a moderator approved, and the server refuses this PATCH too. Throwing
    // keeps the composer open over the draft instead of closing over a post that
    // never saved, which is what the delete door already does.
    if (openPromo('post', id)) {
      throw new Error(t('promoEditHold', { what: t('dpost') }));
    }
    const before = dbRef.current.posts.find(p => p.id === id);
    setDb(prev => ({ ...prev, posts: prev.posts.map(p => (p.id === id ? { ...p, ...updates } : p)) }));
    if (!API_ENABLED) return;
    try {
      const payload: Record<string, any> = {};
      if (updates.text !== undefined) {
        payload.text = updates.text;
        payload.category = updates.category !== undefined ? updates.category : (before?.category || '');
      }
      if (updates.mood !== undefined) payload.mood = updates.mood || '';
      if (updates.place !== undefined) payload.place = updates.place || '';
      if (updates.audience !== undefined) payload.audience = updates.audience;
      if (updates.media !== undefined) payload.media = mediaPayload(updates.media);
      merge({ posts: [mapPost(await api.patch<any>(`/api/posts/${id}/`, payload))] });
    } catch (err) {
      if (before) setDb(prev => ({ ...prev, posts: prev.posts.map(p => (p.id === id ? before : p)) }));
      // The refusal belongs to the screen that owns the draft: a swallowed error
      // read as success and closed the composer over a post that never saved.
      throw err;
    }
  };

  const deletePost = async (id: string) => {
    // Asked before anything is torn out of the lists: a row still under a campaign
    // belongs to the reach somebody paid for, and the server refuses it too. Saying
    // it here is what saves the card from vanishing and springing back a round-trip
    // later, and it is the same answer the demo mode has no server to be told by.
    if (openPromo('post', id)) {
      showToast(t('promoDeleteHold'));
      return;
    }
    const snapshot = dbRef.current;
    const gone = snapshot.posts.find(p => p.id === id);
    const self = currentMe();
    const mine = gone && self && gone.uid === self.id ? self.username : undefined;
    setDb(prev => ({
      ...prev,
      posts: prev.posts.filter(p => p.id !== id),
      comments: prev.comments.filter(c => c.pid !== id),
      reactions: prev.reactions.filter(r => !(r.targetId === id || r.targetId.startsWith(`${id}#m`))),
      saves: prev.saves.filter(s => s.pid !== id),
      reports: prev.reports.filter(r => !(r.type === 'post' && r.targetId === id))
    }));
    if (mine) {
      // The lists still reading my rows lose the id now, and the counter on my
      // card follows; both come back with the snapshot if the server refuses.
      removeListRow('feed', undefined, id);
      removeListRow('feed', { following: 1 }, id);
      removeListRow('profile-posts', { author: mine }, id);
      removeListRow('profile-photos', { author: mine, media: 'image' }, id);
      removeListRow('profile-reels', { author: mine, media: 'video' }, id);
      removeListRow('profile-reels', { author: mine, media: 'video', order: 'views' }, id);
      removeListRow('profile-reels', { author: mine, media: 'video', order: 'oldest' }, id);
      bumpStats(mine, 'posts', -1);
    }
    if (!API_ENABLED) return;
    try {
      await api.del(`/api/posts/${id}/`);
    } catch (err) {
      setDb(snapshot);
      showToast(errText(err, 'The post is still up.'));
    }
  };

  const addComment = async (comment: Comment): Promise<Comment> => {
    if (!API_ENABLED) {
      setDb(prev => ({ ...prev, comments: [...prev.comments, comment] }));
      return comment;
    }
    const row = await api.post<any>('/api/comments/', {
      post: comment.pid,
      parent: comment.parentId || null,
      media_index: comment.mediaIndex === undefined ? null : comment.mediaIndex,
      text: comment.text,
    });
    const saved = mapComment(row);
    setDb(prev => {
      const arrived = prev.comments.some(existing => existing.id === saved.id);
      const next = applyFragment(prev, { comments: [saved] });
      if (arrived) return next;
      // One comment, one count — whether it answers another comment or sits on
      // one picture of a multi-picture post, and whichever list shows it first.
      return {
        ...next,
        posts: next.posts.map(p => (p.id === saved.pid ? moveTally(p, [saved], 1) : p)),
      };
    });
    return saved;
  };

  const deleteComment = async (id: string) => {
    const snapshot = dbRef.current;
    setDb(prev => {
      // A comment takes its thread with it, so the tally moves by the rows that
      // actually leave rather than by one.
      const gone = prev.comments.filter(c => c.id === id || c.parentId === id);
      const pid = gone[0]?.pid;
      return {
        ...prev,
        comments: prev.comments.filter(c => c.id !== id && c.parentId !== id),
        reactions: prev.reactions.filter(r => !(r.targetType === 'comment' && r.targetId === id)),
        reports: prev.reports.filter(r => !(r.type === 'comment' && r.targetId === id)),
        posts: pid
          ? prev.posts.map(p => (p.id === pid ? moveTally(p, gone, -1) : p))
          : prev.posts,
      };
    });
    if (!API_ENABLED) return;
    try {
      await api.del(`/api/comments/${id}/`);
    } catch (err) {
      setDb(snapshot);
      showToast(errText(err, 'The comment is still up.'));
    }
  };

  const isFollowing = (targetId: string) => {
    const self = currentMe();
    const edge = self ? db.follows.find(f => f.follower === self.id && f.following === targetId) : undefined;
    return !!edge && edge.status !== 'pending';
  };

  const followState = (targetId: string): 'none' | 'pending' | 'following' => {
    const self = currentMe();
    const edge = self ? db.follows.find(f => f.follower === self.id && f.following === targetId) : undefined;
    if (!edge) return 'none';
    return edge.status === 'pending' ? 'pending' : 'following';
  };

  const requestFrom = (targetId: string): Follow | null => {
    const self = currentMe();
    if (!self) return null;
    return db.follows.find(f => f.follower === targetId && f.following === self.id && f.status === 'pending') || null;
  };

  const incomingRequests = () => {
    const self = currentMe();
    return self ? db.follows.filter(f => f.following === self.id && f.status === 'pending') : [];
  };

  const mutualIds = () => {
    const self = currentMe();
    if (!self) return [] as string[];
    const mine = new Set(db.follows.filter(f => f.follower === self.id && f.status !== 'pending').map(f => f.following));
    return db.follows.filter(f => f.following === self.id && f.status !== 'pending' && mine.has(f.follower)).map(f => f.follower);
  };

  /**
   * The one-way inbox band: everyone I follow, whether or not they follow me
   * back. Following is the act that puts a person in MY inbox; their inbox only
   * learns of me when a message actually crosses, or when they follow me too.
   * People I have blocked stay out.
   */
  const followedIds = () => {
    const self = currentMe();
    if (!self) return [] as string[];
    const blocks = new Set(db.blocks || []);
    return db.follows
      .filter(f => f.follower === self.id && f.status !== 'pending' && !blocks.has(f.following))
      .map(f => f.following);
  };

  const edgeOf = (followerId: string, followingId: string) =>
    dbRef.current.follows.find(f => f.follower === followerId && f.following === followingId);

  const putEdge = (edge: Follow) => setDb(prev => ({
    ...prev,
    follows: [...prev.follows.filter(f => !(f.follower === edge.follower && f.following === edge.following)), edge]
  }));

  const dropEdge = (followerId: string, followingId: string) => setDb(prev => ({
    ...prev,
    follows: prev.follows.filter(f => !(f.follower === followerId && f.following === followingId))
  }));

  const followInFlight = useRef<Set<string>>(new Set());
  const toggleFollow = async (targetId: string) => {
    // One network round per tap: a rapid second tap on the same author must
    // not read the not-yet-rendered edge and turn the follow into an unfollow.
    if (followInFlight.current.has(targetId)) return;
    followInFlight.current.add(targetId);
    try {
      const self = currentMe();
      if (!self || self.id === targetId) return;
      const username = usernameOf(targetId);
      if (API_ENABLED && !username) return;
      const existing = edgeOf(self.id, targetId);
      if (existing) {
        dropEdge(self.id, targetId);
        if (API_ENABLED) {
          try {
            await api.del(`/api/follows/${username}/`);
          } catch (err) {
            putEdge(existing);
            showToast(errText(err, 'Could not update follow.'));
            return;
          }
        }
        // Only an accepted edge was ever counted; withdrawing an ask moves no
        // total on either card.
        if (existing.status === 'accepted') {
          bumpStats(self.username, 'following', -1);
          bumpStats(username, 'followers', -1);
        }
        if (existing.status === 'pending') {
          // Withdrawing the ask settles the other member's bell row server-side;
          // this reader's own counters are re-read so nothing waits on a visit
          // to Notifications.
          void pullBadges();
          showToast('Follow request cancelled.');
        }
        return;
      }
      const target = dbRef.current.users.find(u => u.id === targetId);
      const pending = !!target?.private;
      putEdge({ follower: self.id, following: targetId, ts: Date.now(), status: pending ? 'pending' : 'accepted' });
      notify(targetId, 'follow', pending ? 'requested to follow you' : 'started following you', pending ? `/u/${self.username}/followers` : `/u/${self.username}`, self.username);
      if (API_ENABLED) {
        try {
          const data = await api.post<any>('/api/follows/', { username });
          putEdge({ follower: self.id, following: targetId, ts: at(data?.created_at) || Date.now(), status: data?.status === 'pending' ? 'pending' : 'accepted' });
          if (data?.status !== 'pending') {
            bumpStats(self.username, 'following', 1);
            bumpStats(username, 'followers', 1);
          }
        } catch (err) {
          dropEdge(self.id, targetId);
          showToast(errText(err, 'Could not follow.'));
          return;
        }
      }
      if (pending) showToast('Follow request sent.');
    } finally {
      followInFlight.current.delete(targetId);
    }
  };

  const requestEdge = (followerId: string) => {
    const self = currentMe();
    return self ? edgeOf(followerId, self.id) : undefined;
  };

  const moderateRequest = async (followerId: string, accept: boolean) => {
    const self = currentMe();
    if (!self) return;
    const edge = requestEdge(followerId);
    if (!edge) return;
    if (accept) putEdge({ ...edge, status: 'accepted' });
    else dropEdge(followerId, self.id);
    if (API_ENABLED) {
      if (!edge.rid) {
        if (accept) putEdge(edge); else putEdge({ ...edge, status: 'pending' });
        showToast('Re-syncing the request list…');
        await resync();
        return;
      }
      try {
        // The username rides along because the row id is only a snapshot: the
        // server answers the request that is actually standing between us.
        await api.post(`/api/follows/requests/${edge.rid}/${accept ? 'accept' : 'decline'}/`, { username: usernameOf(followerId) });
        if (accept) {
          // The ask became a counted edge on both cards the moment the server
          // said yes; the screens already open move with it.
          bumpStats(self.username, 'followers', 1);
          bumpStats(usernameOf(followerId), 'following', 1);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          dropEdge(followerId, self.id);
          // Nothing was waiting, so whatever the bell said about this ask is
          // already out of date — the withdraw settled it.
          void pullBadges();
          showToast('That request is no longer waiting.');
          return;
        }
        if (accept) putEdge(edge); else putEdge({ ...edge, status: 'pending' });
        showToast(errText(err, 'That request could not be updated.'));
        return;
      }
      // Answering on this page is the whole point of the notification, so the
      // server clears the row and the badge is re-read to agree with it.
      void pullBadges();
    }
    if (accept) notify(followerId, 'follow', 'accepted your follow request', `/u/${self.username}`, self.username);
    showToast(accept ? 'Follow request accepted.' : 'Follow request declined.');
  };

  const acceptRequest = (followerId: string) => moderateRequest(followerId, true);
  const declineRequest = (followerId: string) => moderateRequest(followerId, false);

  /** Take a person out of my followers. Silent, and it is not a block. */
  const removeFollower = async (followerId: string) => {
    const self = currentMe();
    if (!self || self.id === followerId) return;
    const edge = edgeOf(followerId, self.id);
    if (!edge) return;
    const username = usernameOf(followerId);
    if (API_ENABLED && !username) return;
    dropEdge(followerId, self.id);
    if (API_ENABLED) {
      try {
        await api.del(`/api/follows/${username}/follower/`);
        bumpStats(self.username, 'followers', -1);
      } catch (err) {
        putEdge(edge);
        showToast(errText(err, 'That follower could not be removed.'));
        return;
      }
    }
    showToast('Follower removed.');
  };

  const myReaction = (targetType: Target, targetId: string) => {
    const self = currentMe();
    if (!self) return null;
    // A tap made this session wins, because the row the server answered with may
    // be a page old. Past that, the server's own answer rides the row itself: a
    // fresh reload starts with no session rows at all, and the highlight used to
    // die with them even though the reaction was sitting in the database.
    const mine = db.reactions.find(r => r.targetType === targetType && r.targetId === targetId && r.uid === self.id)?.kind;
    if (mine) return mine;
    if (targetType === 'post') return db.posts.find(p => p.id === targetId)?.myReaction || null;
    if (targetType === 'media') {
      const [postId, position] = targetId.split('#m');
      return db.posts.find(p => p.id === postId)?.myMediaReactions?.[Number(position)] || null;
    }
    if (targetType === 'message') return db.messages.find(m => m.id === targetId)?.myReaction || null;
    return db.comments.find(c => c.id === targetId)?.myReaction || null;
  };

  /** Server aggregates in API mode; the demo cache counts its own reaction rows. */
  const reactionCount = (targetType: Target, targetId: string): number => {
    if (targetType === 'post') {
      const post = db.posts.find(p => p.id === targetId);
      if (post?.likes !== undefined) return post.likes;
    }
    if (targetType === 'comment') {
      const comment = db.comments.find(c => c.id === targetId);
      if (comment?.likes !== undefined) return comment.likes;
    }
    if (targetType === 'media') {
      const [postId, position] = targetId.split('#m');
      const media = db.posts.find(p => p.id === postId)?.media?.[Number(position)];
      if (media?.likes !== undefined) return media.likes;
    }
    if (targetType === 'message') {
      const row = db.messages.find(m => m.id === targetId);
      // A bubble keeps no tally of its own: the mix under it is the count.
      if (row?.reactionKinds) return Object.values(row.reactionKinds).reduce((sum, n) => sum + (n || 0), 0);
    }
    return db.reactions.filter(r => r.targetType === targetType && r.targetId === targetId).length;
  };

  /** The emoji people actually used, most common first — a post folds in its media. */
  const reactionMix = (targetType: Target, targetId: string): { kind: ReactionKind; n: number }[] => {
    const kinds: Record<string, number> = {};
    const add = (map?: Record<string, number>) => {
      if (!map) return;
      for (const k in map) kinds[k] = (kinds[k] || 0) + (map[k] || 0);
    };
    if (targetType === 'post') {
      const post = db.posts.find(p => p.id === targetId);
      if (post?.reactionKinds || post?.media?.some(m => m.reactionKinds)) {
        add(post?.reactionKinds);
        post?.media?.forEach(m => add(m.reactionKinds));
      } else {
        for (const r of db.reactions) {
          if ((r.targetType === 'post' && r.targetId === targetId) || (r.targetType === 'media' && r.targetId.startsWith(`${targetId}#m`))) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
        }
      }
    } else if (targetType === 'media') {
      const [postId, position] = targetId.split('#m');
      const media = db.posts.find(p => p.id === postId)?.media?.[Number(position)];
      if (media?.reactionKinds) add(media.reactionKinds);
      else for (const r of db.reactions) if (r.targetType === 'media' && r.targetId === targetId) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    } else if (targetType === 'comment' || targetType === 'message') {
      // The row answers with its own mix in API mode; a demo cache has no mix and
      // counts the reactions this seat wrote.
      const row = targetType === 'comment'
        ? db.comments.find(c => c.id === targetId)
        : db.messages.find(m => m.id === targetId);
      if (row?.reactionKinds) add(row.reactionKinds);
      else for (const r of db.reactions) if (r.targetType === targetType && r.targetId === targetId) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    } else {
      for (const r of db.reactions) if (r.targetType === targetType && r.targetId === targetId) kinds[r.kind] = (kinds[r.kind] || 0) + 1;
    }
    return Object.entries(kinds).map(([kind, n]) => ({ kind: kind as ReactionKind, n })).sort((a, b) => reactionRank(a.kind) - reactionRank(b.kind));
  };

  /** The viewer's own take on a post, whether they pressed it on the card or on a photo. */
  const myPostReaction = (postId: string): ReactionKind | null => {
    const direct = myReaction('post', postId);
    if (direct) return direct;
    const post = db.posts.find(p => p.id === postId);
    for (let position = 0; position < (post?.media?.length || 0); position += 1) {
      const mine = myReaction('media', `${postId}#m${position}`);
      if (mine) return mine;
    }
    return null;
  };

  /**
   * The names a card prints under its icons — you, then the people you follow.
   *
   * A stranger is not a name worth printing: the reader already knows how many
   * people reacted, and the row is about the ones they chose to keep near them.
   * The server sends its preview in the same order (you, followed, everyone
   * else), so dropping the last bucket here cannot hide a followed person —
   * they were always printed before the strangers.
   */
  const reactionPeople = (postId: string): { id: string; name: string; kind: ReactionKind; me: boolean }[] => {
    const self = currentMe();
    const post = db.posts.find(p => p.id === postId);
    if (!post) return [];
    const bucket = (uid: string) => (self && uid === self.id ? 0 : followState(uid) === 'following' ? 1 : 2);
    const rows: { id: string; name: string; kind: ReactionKind; me: boolean; at: number }[] = [];
    const mine = myPostReaction(postId);
    if (self && mine) rows.push({ id: self.id, name: self.name, kind: mine, me: true, at: Date.now() });
    if (serverMode && post.people?.length) {
      for (const person of post.people) {
        if (self && person.id === self.id) continue;
        rows.push({ ...person, at: 0 });
      }
    } else {
      const seen = new Set(rows.map(r => r.id));
      for (const r of db.reactions) {
        if (seen.has(r.uid)) continue;
        const onPost = r.targetType === 'post' && r.targetId === postId;
        const onMedia = r.targetType === 'media' && r.targetId.startsWith(`${postId}#m`);
        if (!onPost && !onMedia) continue;
        seen.add(r.uid);
        rows.push({ id: r.uid, name: db.users.find(u => u.id === r.uid)?.name || '', kind: r.kind, me: !!self && r.uid === self.id, at: r.ts });
      }
    }
    return rows
      .filter(r => bucket(r.id) < 2)
      .sort((a, b) => bucket(a.id) - bucket(b.id) || b.at - a.at)
      .slice(0, 3)
      .map(({ id, name, kind, me }) => ({ id, name, kind, me }));
  };

  const react = async (targetType: Target, targetId: string, kind: ReactionKind) => {
    const self = currentMe();
    if (!self) return;
    const mine = (prev: Database) => prev.reactions.filter(r => !(r.targetType === targetType && r.targetId === targetId && r.uid === self.id));
    const existing = myReaction(targetType, targetId);
    const off = existing === kind;
    const nextKind: ReactionKind | null = off ? null : kind;
    // The row's own answer moves with the tap, so an un-reaction is not undone
    // by the older page still wearing the reaction the reader just took off.
    const stamp = (prev: Database, kindNow: ReactionKind | null, lifted: ReactionKind | null): Database => {
      if (targetType === 'message') {
        // A bubble keeps its mix on the row itself, so the emoji and the mix move
        // in one write: an undo puts both back exactly as the server had them.
        const shift = (map?: Record<string, number>) => {
          const next = { ...(map || {}) };
          if (lifted) {
            const left = (next[lifted] || 0) - 1;
            if (left > 0) next[lifted] = left; else delete next[lifted];
          }
          if (kindNow) next[kindNow] = (next[kindNow] || 0) + 1;
          return next;
        };
        return {
          ...prev,
          messages: prev.messages.map(m => (m.id !== targetId ? m : {
            ...m, myReaction: kindNow || undefined, reactionKinds: shift(m.reactionKinds),
          })),
        };
      }
      if (targetType === 'post') {
        return { ...prev, posts: prev.posts.map(p => (p.id === targetId ? { ...p, myReaction: kindNow || undefined } : p)) };
      }
      if (targetType === 'comment') {
        return { ...prev, comments: prev.comments.map(c => (c.id === targetId ? { ...c, myReaction: kindNow || undefined } : c)) };
      }
      const [postId, position] = targetId.split('#m');
      const pos = Number(position);
      return { ...prev, posts: prev.posts.map(p => {
        if (p.id !== postId) return p;
        const perPhoto = { ...(p.myMediaReactions || {}) };
        if (kindNow) perPhoto[pos] = kindNow; else delete perPhoto[pos];
        return { ...p, myMediaReactions: perPhoto };
      }) };
    };
    setDb(prev => stamp({
      ...prev,
      reactions: nextKind ? [...mine(prev), { id: uid(), targetType, targetId, uid: self.id, kind: nextKind, ts: Date.now() }] : mine(prev),
    }, nextKind, existing));
    if (!API_ENABLED) return;
    if (targetType === 'message') {
      // No tally column under a bubble and no room to shout to: the row carries it.
      try {
        if (off) await api.del('/api/reactions/toggle/', { target_type: targetType, target_id: targetId });
        else await api.post('/api/reactions/', { target_type: targetType, target_id: targetId, kind });
      } catch (err) {
        setDb(prev => stamp({
          ...prev,
          reactions: existing
            ? [...mine(prev), { id: uid(), targetType, targetId, uid: self.id, kind: existing, ts: Date.now() }]
            : mine(prev)
        }, existing, nextKind));
        showToast(errText(err, 'Sign in to react.'));
      }
      return;
    }
    bumpCount(targetType, targetId, (nextKind ? 1 : 0) - (existing ? 1 : 0));
    bumpKinds(targetType, targetId, existing, nextKind);
    try {
      if (off) await api.del('/api/reactions/toggle/', { target_type: targetType, target_id: targetId });
      else await api.post('/api/reactions/', { target_type: targetType, target_id: targetId, kind });
    } catch (err) {
      setDb(prev => stamp({
        ...prev,
        reactions: existing
          ? [...mine(prev), { id: uid(), targetType, targetId, uid: self.id, kind: existing, ts: Date.now() }]
          : mine(prev)
      }, existing, nextKind));
      bumpCount(targetType, targetId, (existing ? 1 : 0) - (nextKind ? 1 : 0));
      bumpKinds(targetType, targetId, nextKind, existing);
      showToast(errText(err, 'Sign in to react.'));
    }
  };

  const isSaved = (pid: string) => {
    const self = currentMe();
    return !!self && db.saves.some(s => s.uid === self.id && s.pid === pid);
  };

  const toggleSave = async (pid: string) => {
    const self = currentMe();
    if (!self) return;
    const saved = isSaved(pid);
    const mine = (prev: Database) => prev.saves.filter(s => !(s.uid === self.id && s.pid === pid));
    setDb(prev => ({ ...prev, saves: saved ? mine(prev) : [...mine(prev), { uid: self.id, pid, ts: Date.now() }] }));
    if (API_ENABLED) {
      try {
        if (saved) {
          await api.del(`/api/saved/posts/${pid}/`);
          // Un-saving takes the row off the saved shelf this seat is reading,
          // not just out of the cache beneath it.
          removeListRow('saved-posts', undefined, pid);
        } else await api.post('/api/saved/posts/', { post: pid });
      } catch (err) {
        setDb(prev => ({ ...prev, saves: saved ? [...mine(prev), { uid: self.id, pid, ts: Date.now() }] : mine(prev) }));
        showToast(errText(err, 'Could not save.'));
        return;
      }
    }
    showToast(saved ? t('unsave') : t('saved'));
  };

  /** Shares and views are tallies on one post, so they move without a row rewrite. */
  const bumpTally = (pid: string, field: 'shares' | 'views', delta: number) =>
    setDb(prev => ({ ...prev, posts: prev.posts.map(p => (p.id === pid ? { ...p, [field]: (p[field] ?? 0) + delta } : p)) }));

  const settleTally = (pid: string, field: 'shares' | 'views', value: unknown) => {
    if (typeof value !== 'number') return;
    setDb(prev => ({ ...prev, posts: prev.posts.map(p => (p.id === pid ? { ...p, [field]: value } : p)) }));
  };

  /** Whether the share button is allowed to open at all, as the console's desk answers. */
  const mayShare = async (pid: string): Promise<string | null> => {
    if (!API_ENABLED) return null;
    try {
      const data = await api.get<any>(`/api/posts/${pid}/share/`);
      if (data?.allowed === false) return data.detail || 'Wait a moment and share again.';
      return null;
    } catch {
      // A desk that will not answer is not a reason to stop a person sharing.
      return null;
    }
  };

  const sharePost = async (pid: string, people?: string[]) => {
    if (!API_ENABLED) {
      // A demo has no ledger to call a repeat, so the tally moves with the pick list.
      bumpTally(pid, 'shares', people ? people.length : 1);
      return;
    }
    // A link that left for another app is already out of the app's hands, so the
    // number moves now and the server agrees on the next read. A share to named
    // people is the other case: only a person this post never reached is news, so
    // the tally waits for the answer rather than jumping and being clawed back.
    if (!people) bumpTally(pid, 'shares', 1);
    try {
      const data = await api.post<any>(`/api/posts/${pid}/share/`, people ? { with: people } : {});
      settleTally(pid, 'shares', data?.share_count);
    } catch { /* the link left anyway; the next read settles the number */ }
  };

  const countView = async (pid: string) => {
    bumpTally(pid, 'views', 1);
    if (!API_ENABLED) return;
    try {
      const data = await api.post<any>(`/api/posts/${pid}/view/`, {});
      settleTally(pid, 'views', data?.views);
    } catch { /* a reel still plays when its counter refuses */ }
  };

  const blockedIds = () => db.blocks || [];
  const isBlocked = (targetId: string) => (db.blocks || []).includes(targetId);

  const blockUser = async (targetId: string) => {
    const self = currentMe();
    if (!self || self.id === targetId) return;
    const before = dbRef.current.blocks || [];
    setDb(prev => ({ ...prev, blocks: [...before.filter(id => id !== targetId), targetId] }));
    if (API_ENABLED) {
      const username = usernameOf(targetId);
      if (!username) return;
      try {
        await api.post('/api/blocks/', { username });
      } catch (err) {
        setDb(prev => ({ ...prev, blocks: before }));
        showToast(errText(err, 'Could not block.'));
        return;
      }
    }
    // A block severs the follow in both directions, and the feed is built from
    // that graph — so the shelves that show their work are dropped, not patched.
    setDb(prev => ({
      ...prev,
      follows: prev.follows.filter(f => !(
        (f.follower === self.id && f.following === targetId) || (f.follower === targetId && f.following === self.id)
      )),
    }));
    forgetLists('feed');
    forgetLists('reels');
    forgetLists('posts');
    showToast('Blocked. Their posts are out of your feed.');
  };

  const unblockUser = async (targetId: string) => {
    const before = dbRef.current.blocks || [];
    setDb(prev => ({ ...prev, blocks: before.filter(id => id !== targetId) }));
    if (API_ENABLED) {
      const username = usernameOf(targetId);
      if (!username) return;
      try {
        await api.del(`/api/blocks/${username}/`);
      } catch (err) {
        setDb(prev => ({ ...prev, blocks: before }));
        showToast(errText(err, 'Could not unblock.'));
        return;
      }
    }
    forgetLists('feed');
    forgetLists('reels');
    forgetLists('posts');
    showToast('Unblocked.');
  };

  const isListingSaved = (lid: string) => {
    const self = currentMe();
    return !!self && (db.listingSaves || []).some(s => s.uid === self.id && s.lid === lid);
  };

  const toggleListingSave = async (lid: string) => {
    const self = currentMe();
    if (!self) return;
    const saved = isListingSaved(lid);
    const mine = (prev: Database) => (prev.listingSaves || []).filter(s => !(s.uid === self.id && s.lid === lid));
    setDb(prev => ({ ...prev, listingSaves: saved ? mine(prev) : [...mine(prev), { uid: self.id, lid, ts: Date.now() }] }));
    if (API_ENABLED) {
      try {
        if (saved) {
          await api.del(`/api/saved/listings/${lid}/`);
          removeListRow('saved-listings', undefined, lid);
        } else await api.post('/api/saved/listings/', { listing: lid });
      } catch (err) {
        setDb(prev => ({ ...prev, listingSaves: saved ? [...mine(prev), { uid: self.id, lid, ts: Date.now() }] : mine(prev) }));
        showToast(errText(err, 'Could not save.'));
        return;
      }
    }
    showToast(saved ? t('unsave') : t('saved'));
  };

  /**
   * Demo mode writes notification rows into the local feed. With the API the
   * server owns them, so this only nudges the badge and the caller re-syncs.
   */
  const notify = (targetUid: string, kind: NotificationKind, text: string, href?: string, actor?: string) => {
    if (API_ENABLED) return;
    setDb(prev => ({
      ...prev,
      notifications: [{ id: uid(), uid: targetUid, kind, text, href, actor, ts: Date.now(), read: false }, ...prev.notifications]
    }));
  };

  const markAllRead = async () => {
    const self = currentMe();
    if (!self) return;
    // Only an API session needs a stored badge: the server counts what the
    // client has not fetched. A demo session holds every row, so writing an
    // aggregate here would freeze the bell at zero and hide anything that
    // arrives afterwards.
    setDb(prev => ({
      ...prev,
      notifications: prev.notifications.map(n => (n.uid === self.id ? { ...n, read: true } : n)),
      ...(API_ENABLED ? { unread: { notifications: 0, messages: prev.unread?.messages || 0 } } : {})
    }));
    if (!API_ENABLED) return;
    try {
      await api.post('/api/notifications/read/', {});
    } catch (err) {
      showToast(errText(err, 'Notifications are still unread.'));
      await resync();
    }
  };

  /**
   * Opening one activity is a read receipt the server has to remember; marking
   * only the local copy would bring the dot back on the next load.
   */
  const markRead = async (id: string) => {
    const self = currentMe();
    if (!self) return;
    setDb(prev => ({
      ...prev,
      notifications: prev.notifications.map(n => (n.id === id && n.uid === self.id ? { ...n, read: true } : n))
    }));
    if (!API_ENABLED) return;
    try {
      await api.post('/api/notifications/read/', { ids: [id] });
      void pullBadges();
    } catch { /* the worst case is a dot that returns on reload */ }
  };

  // `promo` is the campaign the advert was carrying the reader in from. It buys the
  // server nothing on its own — only a message that really left the composer is
  // counted, and only against a campaign the reach ledger says it was shown.
  const sendMessage = async (to: string, text: string, promo?: string, replyTo?: string) => {
    const self = currentMe();
    const body = text.trim();
    if (!self || !body) return;
    // The chip is drawn from the row this composer is answering, so the quote is
    // on screen the moment the bubble is — not when the server hands the row back.
    const quoted = replyTo ? dbRef.current.messages.find(m => m.id === replyTo) : undefined;
    const card = quoted ? {
      id: quoted.id,
      from: quoted.from,
      name: dbRef.current.users.find(u => u.id === quoted.from)?.name || quoted.from,
      text: quoted.text,
      deleted: quoted.deleted,
    } : null;
    if (!API_ENABLED) {
      const id = uid();
      const sent: Message = { id, from: self.id, to, text: body, ts: Date.now(), read: false, status: 'sent', reply: card };
      setDb(prev => ({
        ...prev,
        // A receipt still waiting from an earlier session was delivered long ago.
        messages: [...prev.messages.map(m => (m.from === self.id && m.status === 'sent' ? { ...m, status: 'delivered' as const } : m)), sent],
        notifications: [{ id: uid(), uid: to, kind: 'message', actor: self.id, text: 'sent you a message', href: `/messages/${self.username}`, ts: Date.now(), read: false }, ...prev.notifications],
        // Against a server the chat door writes the campaign's own number; here the
        // sentence leaving this composer is that same event, and a payer watching an
        // offline build would otherwise see a chat arrive and their count not move.
        ...(promo ? {
          promotions: prev.promotions.map(row => (row.id !== promo ? row : { ...row, messages: (row.messages ?? 0) + 1 })),
        } : {}),
      }));
      setTimeout(() => setDb(prev => ({
        ...prev,
        messages: prev.messages.map(m => (m.id === id && m.status === 'sent' ? { ...m, status: 'delivered' as const } : m)),
      })), 1500);
      return;
    }
    const username = usernameOf(to);
    if (!username) return;
    const optimistic = { id: uid(), from: self.id, to, text: body, ts: Date.now(), read: false, status: 'sent' as const, reply: card };
    setDb(prev => ({ ...prev, messages: [...prev.messages, optimistic] }));
    try {
      const row = await api.post<any>(`/api/messages/${username}/`, {
        text: body, ...(promo ? { promo } : {}), ...(replyTo ? { reply: replyTo } : {}),
      });
      const real = mapMessage(row, self.id, to);
      setDb(prev => {
        // A live wire can beat the response to the same row. Whichever arrives
        // second must not leave the bubble on screen twice under two ids.
        const echoed = prev.messages.some(m => m.id === real.id);
        return {
          ...prev,
          messages: echoed
            ? prev.messages.filter(m => m.id !== optimistic.id)
            : prev.messages.map(m => (m.id === optimistic.id ? real : m)),
        };
      });
      // The first message to a person makes the thread the inbox is a list of.
      pushListRow('inbox', undefined, to);
    } catch (err) {
      setDb(prev => ({ ...prev, messages: prev.messages.filter(m => m.id !== optimistic.id) }));
      showToast(errText(err, 'Message not sent.'));
    }
  };

  /**
   * Reword one of my own messages inside the editing window. The bubble keeps its
   * place and gains an "edited" mark, and the other person's screen follows on the
   * same wire a new message uses. Nothing is sent until the tick is pressed, so a
   * composer closed halfway leaves the original words exactly where they were.
   */
  const editMessage = async (id: string, text: string): Promise<boolean> => {
    const self = currentMe();
    const body = text.trim();
    if (!self || !body) return false;
    const before = dbRef.current.messages.find(m => m.id === id);
    if (!before) return false;
    const stamped = { ...before, text: body, edited: Date.now() };
    setDb(prev => ({ ...prev, messages: prev.messages.map(m => (m.id === id ? stamped : m)) }));
    if (!API_ENABLED) return true;
    try {
      const row = await api.patch<any>(`/api/messages/item/${id}/edit/`, { text: body });
      const real = mapMessage(row, self.id, before.to);
      setDb(prev => ({ ...prev, messages: prev.messages.map(m => (m.id === id ? real : m)) }));
      return true;
    } catch (err) {
      setDb(prev => ({ ...prev, messages: prev.messages.map(m => (m.id === id ? before : m)) }));
      showToast(errText(err, 'The message could not be edited.'));
      return false;
    }
  };

  /**
   * Take one of my messages out of both copies of the thread. The row stays and
   * its words go, so nobody is left looking at a gap they cannot explain.
   */
  const deleteMessage = async (id: string): Promise<boolean> => {
    const self = currentMe();
    if (!self) return false;
    const before = dbRef.current.messages.find(m => m.id === id);
    if (!before) return false;
    const retracted = { ...before, text: '', deleted: true };
    setDb(prev => ({ ...prev, messages: prev.messages.map(m => (m.id === id ? retracted : m)) }));
    if (!API_ENABLED) return true;
    try {
      await api.del(`/api/messages/item/${id}/delete/`);
      return true;
    } catch (err) {
      setDb(prev => ({ ...prev, messages: prev.messages.map(m => (m.id === id ? before : m)) }));
      showToast(errText(err, 'The message could not be deleted.'));
      return false;
    }
  };

  /**
   * Deleting a conversation is my side only: the row leaves my inbox at once,
   * the other member keeps theirs, and the hidden id is remembered locally so a
   * followed person does not resurface as a suggested row. Their next message
   * puts the thread back — that is the server's rule, and the bell that
   * announces it re-adds the row the same way a first message does.
   */
  const deleteConversation = async (to: string): Promise<boolean> => {
    const self = currentMe();
    if (!self) return false;
    const before = dbRef.current.messages;
    // A deleted thread takes its unread rows out of the badge with it, so the
    // dot moves on the click instead of waiting for the re-pull underneath.
    const unreads = dbRef.current.messages.filter(m => m.from === to && m.to === self.id && !m.read).length;
    setDb(prev => ({
      ...prev,
      messages: prev.messages.filter(m => !((m.from === self.id && m.to === to) || (m.from === to && m.to === self.id))),
      hiddenConversations: [...(prev.hiddenConversations || []).filter(id => id !== to), to],
      notifications: prev.notifications.filter(n => !(
        n.kind === 'message' && n.actor === to && (n.uid === self.id || !n.uid)
      )),
      unread: prev.unread
        ? { ...prev.unread, messages: Math.max(0, (prev.unread.messages || 0) - unreads) }
        : prev.unread,
    }));
    removeListRow('inbox', undefined, to);
    if (!API_ENABLED) return true;
    const username = usernameOf(to);
    if (!username) return false;
    try {
      await api.del(`/api/messages/${username}/conversation/`);
      void pullBadges();
      return true;
    } catch (err) {
      setDb(prev => ({ ...prev, messages: before, hiddenConversations: (prev.hiddenConversations || []).filter(id => id !== to) }));
      showToast(errText(err, 'Could not delete the conversation.'));
      void refreshList('inbox', inboxListDef(self.id));
      // The thread came back, so whatever the badge gave up has to come back too.
      void pullBadges();
      return false;
    }
  };

  /**
   * Opening a thread reads all of it — including the messages above the page
   * this screen happened to load. So the server is asked in server mode, and the
   * badge is re-pulled rather than decremented by whatever rows were cached.
   * Receipts are cosmetic: a failed mark still reads locally and never
   * interrupts the conversation.
   */
  // Stable identity: a thread screen calls this on open, and a fresh function
  // per render would turn that one call into a request per render.
  const markThreadRead = useCallback(async (username: string, opts?: { force?: boolean }) => {
    const self = currentMe();
    const other = dbRef.current.users.find(u => u.username === username);
    if (!self || !other) return;
    const unread = dbRef.current.messages.filter(m => m.from === other.id && m.to === self.id && !m.read);
    // Nothing cached reads, but the badge says something does: the row is
    // simply above the pages this thread has walked. Ask the server anyway.
    // force skips the guard for socket deliveries, which arrive before the
    // render that would make dbRef see them.
    if (!opts?.force && !unread.length && !dbRef.current.unread?.messages) return;
    setDb(prev => ({
      ...prev,
      messages: prev.messages.map(m => (m.from === other.id && m.to === self.id && !m.read ? { ...m, read: true } : m)),
      unread: prev.unread ? { ...prev.unread, messages: Math.max(0, (prev.unread.messages || 0) - unread.length) } : prev.unread,
    }));
    if (!API_ENABLED) return;
    try {
      const done = await api.post<any>(`/api/messages/${username}/read/`, {});
      // The unread dot rides on the inbox row, so the row has to be re-read —
      // in place. Dropping the whole list here re-armed the column's first-load
      // skeleton on every receipt.
      refreshList('inbox', inboxListDef(self.id));
      // Opening the thread is also how most people arrive at it, and the server
      // just marked that person's bells read on the way. The tray has to hear:
      // a message notification still shining next to the reply it caused.
      if (Number(done?.notifications) > 0) {
        refreshList('notifications', { path: '/notifications/', frag: notificationsFragment });
      }
    } catch {}
    void pullBadges();
  }, [pullBadges]);

  useEffect(() => {
    // A card's "Mark as read" button is pressed with no page in front of it, and
    // the worker cannot do the call itself: it has no access to cookies, so it
    // cannot carry the seat's token. The window that is open does the reading,
    // and the bell clears without anybody navigating anywhere.
    if (!pushSupported()) return;
    const onRead = async (event: MessageEvent) => {
      const username = (event.data as { read?: unknown } | null)?.read;
      if (typeof username !== 'string' || !username) return;
      if (!dbRef.current.users.some(u => u.username === username)) {
        // A first message from somebody this session never met has no cached row
        // to read, and quietly fetching the person is the only way to clear it
        // without dragging the reader into a thread they did not ask to open.
        const found = await loadPerson(username).catch(() => null);
        if (!found) return;
      }
      void markThreadRead(username, { force: true });
    };
    navigator.serviceWorker.addEventListener('message', onRead);
    return () => navigator.serviceWorker.removeEventListener('message', onRead);
  }, [markThreadRead, loadPerson]);

  /**
   * A room's own answer: what it is called, who runs it, and every face inside.
   * Every door that changes the crowd speaks in this same shape, so the info page,
   * the thread header and the inbox row are filled by one read rather than three
   * that can disagree about how many people are in there.
   */
  const readGroup = useCallback(async (roomId: string): Promise<Group | null> => {
    if (!API_ENABLED || !roomId) return null;
    try {
      const page = await api.get<any>(`/api/messages/groups/${roomId}/info/`);
      merge(groupInfoFragment(page));
      return page?.group
        ? mapGroup(page.group, Array.isArray(page.members) ? page.members : undefined)
        : null;
    } catch (err) {
      showToast(errText(err, 'Could not open this group.'));
      return null;
    }
  }, [merge, showToast]);

  /**
   * Open a room with a crowd in it. The server is what tells every added member
   * they are inside — one bell row each, the writer aside — so this only has to
   * land the row in this seat's own column and hand the caller the room to walk
   * into. The card the create answers with is the inbox row itself, which is why
   * the new room is already sitting at the head when the thread opens.
   */
  const createGroup = useCallback(async (name: string, memberIds: string[], text?: string, avatarUrl?: string): Promise<Group | null> => {
    const self = currentMe();
    const trimmed = name.trim();
    if (!self || !trimmed || !memberIds.length) return null;
    const face = (avatarUrl || '').trim();
    const picked = memberIds
      .map(id => dbRef.current.users.find(u => u.id === id))
      .filter((u): u is User => !!u);
    if (!API_ENABLED) {
      const id = uid();
      const body = (text || '').trim();
      const group: Group = {
        id, name: trimmed, admin: self.id, adminCard: self, mine: true,
        faces: picked, members: [self, ...picked], count: picked.length,
        avatar: face,
      };
      setDb(prev => ({
        ...prev,
        groups: [...(prev.groups || []).filter(g => g.id !== id), group],
        messages: body
          ? [...prev.messages, { id: uid(), from: self.id, to: '', room: id, senderName: self.name, text: body, ts: Date.now(), read: true }]
          : prev.messages,
      }));
      pushListRow('inbox', undefined, `g${id}`);
      return group;
    }
    const first = (text || '').trim();
    try {
      const page = await api.post<any>('/api/messages/groups/', {
        name: trimmed, members: memberIds,
        ...(first ? { text: first } : {}), ...(face ? { avatar_url: face } : {}),
      });
      if (page?.card) merge(inboxFragment(self.id)([page.card]));
      else if (page?.group) merge(groupInfoFragment({ group: page.group }));
      pushListRow('inbox', undefined, `g${idOf(page?.group?.id)}`);
      return page?.group ? mapGroup(page.group, Array.isArray(page.group.members) ? page.group.members : undefined) : null;
    } catch (err) {
      showToast(errText(err, 'Could not create the group.'));
      return null;
    }
  }, [merge, showToast]);

  /**
   * A word into a room. The bubble goes up the moment it leaves the field, from the
   * same shape the pair's thread writes, because the row is the sender's own and no
   * server round-trip can make it not exist. Who else is told they are inside is the
   * server's business, not this one's.
   */
  const sendGroupMessage = useCallback(async (roomId: string, text: string, replyTo?: string) => {
    const self = currentMe();
    const body = text.trim();
    if (!self || !body || !roomId) return;
    const quoted = replyTo ? dbRef.current.messages.find(m => m.id === replyTo) : undefined;
    const card = quoted ? {
      id: quoted.id,
      from: quoted.from,
      name: quoted.senderName || dbRef.current.users.find(u => u.id === quoted.from)?.name || quoted.from,
      text: quoted.text,
      deleted: quoted.deleted,
    } : null;
    const optimistic: Message = {
      id: uid(), from: self.id, to: '', room: roomId, senderName: self.name,
      text: body, ts: Date.now(), read: true, status: 'sent', reply: card,
    };
    setDb(prev => ({ ...prev, messages: [...prev.messages, optimistic] }));
    pushListRow(`thread:g${roomId}`, undefined, optimistic.id);
    pushListRow('inbox', undefined, `g${roomId}`);
    if (!API_ENABLED) {
      setTimeout(() => setDb(prev => ({
        ...prev,
        messages: prev.messages.map(m => (m.id === optimistic.id ? { ...m, status: 'delivered' as const } : m)),
      })), 900);
      return;
    }
    try {
      const row = await api.post<any>(`/api/messages/groups/${roomId}/`, {
        text: body, ...(replyTo ? { reply: replyTo } : {}),
      });
      const real = mapMessage(row, self.id, '', roomId);
      setDb(prev => {
        // A live wire can beat the response to the same row, and a room has more
        // wires reaching it than a pair does. Whichever lands second must not leave
        // the sentence on screen twice under two ids.
        const echoed = prev.messages.some(m => m.id === real.id);
        return {
          ...prev,
          messages: echoed
            ? prev.messages.filter(m => m.id !== optimistic.id)
            : prev.messages.map(m => (m.id === optimistic.id ? real : m)),
        };
      });
    } catch (err) {
      setDb(prev => ({ ...prev, messages: prev.messages.filter(m => m.id !== optimistic.id) }));
      showToast(errText(err, 'Message not sent.'));
    }
  }, [showToast]);

  /**
   * How far this seat has read in a room. The mark is the member's own — one column
   * on a message can only answer for one reader, and a room has many — so this
   * settles nothing by decree: the row is stamped at the newest word and the bells
   * about this room are cleared, then the inbox is re-read for the server's number.
   */
  const markGroupRead = useCallback(async (roomId: string, opts?: { force?: boolean }) => {
    const self = currentMe();
    if (!self || !roomId) return;
    const unread = dbRef.current.messages.filter(m => m.room === roomId && m.from !== self.id && !m.read).length;
    if (!opts?.force && !unread && !dbRef.current.unread?.messages) return;
    setDb(prev => ({
      ...prev,
      messages: prev.messages.map(m => (m.room === roomId && m.from !== self.id ? { ...m, read: true, unread: 0 } : m)),
      unread: prev.unread ? { ...prev.unread, messages: Math.max(0, (prev.unread.messages || 0) - unread) } : prev.unread,
      notifications: prev.notifications.map(n => (
        n.href === `/messages/g/${roomId}` && !n.read ? { ...n, read: true } : n
      )),
    }));
    if (!API_ENABLED) return;
    try {
      const done = await api.post<any>(`/api/messages/groups/${roomId}/read/`, {});
      refreshList('inbox', inboxListDef(self.id));
      if (Number(done?.read) > 0) {
        refreshList('notifications', { path: '/notifications/', frag: notificationsFragment });
      }
    } catch {}
    void pullBadges();
  }, [pullBadges]);

  /**
   * The admin's three doors, and the member's one. Each answers with the room and
   * its whole crowd, so the page the write was made from is settled by the write's
   * own response — a list that re-pulled itself after every change would show the
   * crowd that existed a moment ago and read as the tap being ignored.
   */
  const groupWrite = useCallback(async (roomId: string, door: string, payload: any, fallback: string): Promise<Group | null> => {
    const self = currentMe();
    if (!self || !roomId) return null;
    if (!API_ENABLED) return null;
    try {
      const page = await api.post<any>(`/api/messages/groups/${roomId}/${door}/`, payload);
      merge(groupInfoFragment(page));
      return page?.group ? mapGroup(page.group, Array.isArray(page.members) ? page.members : undefined) : null;
    } catch (err) {
      showToast(errText(err, fallback));
      return null;
    }
  }, [merge, showToast]);

  const groupAdd = useCallback(async (roomId: string, memberIds: string[]): Promise<boolean> => {
    if (!memberIds.length) return false;
    const self = currentMe();
    if (!self) return false;
    if (!API_ENABLED) {
      // A demo room adds its crowd to the record the same way the server does, so
      // the member list on the info page answers for the tap.
      setDb(prev => ({
        ...prev,
        groups: (prev.groups || []).map(g => {
          if (g.id !== roomId) return g;
          const faces = [...(g.faces || []), ...memberIds
            .map(id => prev.users.find(u => u.id === id))
            .filter((u): u is User => !!u && !(g.faces || []).some(f => f.id === u.id))];
          return { ...g, faces, members: faces, count: faces.length };
        }),
      }));
      return true;
    }
    return !!(await groupWrite(roomId, 'add', { members: memberIds }, 'Could not add them to the group.'));
  }, [groupWrite]);

  const groupRemove = useCallback(async (roomId: string, memberId: string): Promise<boolean> => {
    const self = currentMe();
    if (!self || !memberId || memberId === self.id) return false;
    if (!API_ENABLED) {
      setDb(prev => ({
        ...prev,
        groups: (prev.groups || []).map(g => (g.id !== roomId ? g : {
          ...g,
          faces: (g.faces || []).filter(u => u.id !== memberId),
          members: (g.members || []).filter(u => u.id !== memberId),
          count: Math.max(0, (g.count || 0) - 1),
        })),
      }));
      return true;
    }
    return !!(await groupWrite(roomId, 'remove', { members: [memberId] }, 'Could not remove them from the group.'));
  }, [groupWrite]);

  const groupTransfer = useCallback(async (roomId: string, memberId: string): Promise<boolean> => {
    const self = currentMe();
    if (!self || !memberId || memberId === self.id) return false;
    if (!API_ENABLED) {
      setDb(prev => ({
        ...prev,
        groups: (prev.groups || []).map(g => (g.id !== roomId ? g : {
          ...g, admin: memberId, adminCard: (g.members || []).find(u => u.id === memberId) || g.adminCard, mine: false,
        })),
      }));
      return true;
    }
    return !!(await groupWrite(roomId, 'transfer', { member: memberId }, 'Could not hand the group over.'));
  }, [groupWrite]);

  /**
   * Walk out of a room. The row leaves this column, its words leave this cache, and
   * the badge is re-pulled rather than guessed at: only the server knows how many of
   * those words this member had never seen.
   */
  const groupLeave = useCallback(async (roomId: string): Promise<boolean> => {
    const self = currentMe();
    if (!self || !roomId) return false;
    setDb(prev => ({
      ...prev,
      groups: (prev.groups || []).filter(g => g.id !== roomId),
      messages: prev.messages.filter(m => m.room !== roomId),
    }));
    removeListRow('inbox', undefined, `g${roomId}`);
    if (!API_ENABLED) return true;
    try {
      await api.post(`/api/messages/groups/${roomId}/leave/`, {});
      void pullBadges();
      return true;
    } catch (err) {
      showToast(errText(err, 'Could not leave the group.'));
      void readGroup(roomId);
      void refreshList('inbox', inboxListDef(self.id));
      return false;
    }
  }, [pullBadges, readGroup, showToast]);

  /**
   * Take a room out of my own column. The crowd keeps their rows and the room keeps its
   * words: this is the same quiet delete a pair's thread gets, not an exit. A sentence
   * said inside puts it back, which is the server's rule, so nothing is cached away
   * here that a later read would need.
   */
  const groupHide = useCallback(async (roomId: string): Promise<boolean> => {
    const self = currentMe();
    if (!self || !roomId) return false;
    const key = `g${roomId}`;
    removeListRow('inbox', undefined, key);
    void pullBadges();
    if (!API_ENABLED) return true;
    try {
      await api.post(`/api/messages/groups/${roomId}/conversation/`, {});
      return true;
    } catch (err) {
      showToast(errText(err, 'Could not delete the conversation.'));
      void refreshList('inbox', inboxListDef(self.id));
      return false;
    }
  }, [pullBadges, showToast]);

  /**
   * End a room for everybody. Only the admin is handed this door, and the server refuses
   * it for anyone else; the words go with the row, so the cache drops them rather than
   * waiting for a read that would answer with a 404.
   */
  const groupDelete = useCallback(async (roomId: string): Promise<boolean> => {
    const self = currentMe();
    if (!self || !roomId) return false;
    setDb(prev => ({
      ...prev,
      groups: (prev.groups || []).filter(g => g.id !== roomId),
      messages: prev.messages.filter(m => m.room !== roomId),
    }));
    removeListRow('inbox', undefined, `g${roomId}`);
    if (!API_ENABLED) return true;
    try {
      await api.post(`/api/messages/groups/${roomId}/delete/`, {});
      void pullBadges();
      return true;
    } catch (err) {
      showToast(errText(err, 'Could not delete the group.'));
      void refreshList('inbox', inboxListDef(self.id));
      return false;
    }
  }, [pullBadges, showToast]);

  const addReport = async (type: 'post' | 'comment' | 'listing' | 'profile', targetId: string, reason: string, note: string) => {
    const self = currentMe();
    if (!self) return;
    if (!API_ENABLED) {
      setDb(prev => {
        const reports = [...prev.reports, { id: uid(), type, targetId, by: self.id, reason, note, ts: Date.now(), status: 'open' as const }];
        let posts = prev.posts;
        if (type === 'post') {
          const distinct = new Set(reports.filter(r => r.type === 'post' && r.targetId === targetId && r.status === 'open').map(r => r.by)).size;
          if (distinct >= prev.settings.threshold) {
            posts = prev.posts.map(p => (p.id === targetId && p.status === 'live' ? { ...p, status: 'hidden' as const } : p));
          }
        }
        return { ...prev, reports, posts };
      });
      showToast(t('reported'));
      return;
    }
    try {
      const row = mapReport(await api.post<any>('/api/moderation/reports/', { target_type: type, target_id: targetId, reason, details: note }));
      merge({ reports: [row] });
      if (type === 'post') {
        // Enough open reports and the server hides the post — the row says which.
        try {
          merge({ posts: [mapPost(await api.get<any>(`/api/posts/${targetId}/`))] });
        } catch { /* the author may no longer be allowed to read it */ }
      }
      showToast(t('reported'));
    } catch (err) {
      showToast(errText(err, 'Report not sent.'));
    }
  };

  const logAudit = (action: string, target: string, reason: string) => {
    if (API_ENABLED) return;
    const self = currentMe();
    if (!self) return;
    setDb(prev => ({ ...prev, audit: [{ id: uid(), ts: Date.now(), actor: self.id, action, target, reason }, ...prev.audit] }));
  };

  // A campaign with no end date is a run that goes on until the payer stops it, so an
  // absent `ends_at` is not an expired one. Reading it as expiry is what made the
  // "Why am I seeing this" card answer nothing on a post that was plainly advertised.
  const activePromo = (targetType: 'post' | 'listing', targetId: string) =>
    db.promotions.find(p => p.targetType === targetType && p.targetId === targetId
      && p.status === 'active' && (!p.ends || p.ends > Date.now()));

  /**
   * The campaign a person's own post or advert is already under, whether the desk has
   * approved it or not. `activePromo` is a reader looking at a paid card; this is the
   * payer looking at the promote door. A refused or finished campaign is not here —
   * that target can be bought again.
   */
  const openPromo = (targetType: 'post' | 'listing', targetId: string) =>
    db.promotions.find(p => p.targetType === targetType && p.targetId === targetId
      && (p.status === 'pending' || p.status === 'active' || p.status === 'paused')
      && (!p.ends || p.ends > Date.now()));

  /**
   * The grey-with-a-reason the closed features already use, for a row a campaign is
   * holding. A moderator approved one picture and one sentence, and the audience that
   * was bought is being shown that promise; the author editing underneath the run
   * changes what those people see without anybody looking again. The server refuses
   * the write, so this only saves them from opening a form they cannot save in.
   */
  const promoLock = (targetType: 'post' | 'listing', targetId: string): FeatureLock | null => {
    if (!openPromo(targetType, targetId)) return null;
    const msg = t('promoEditHold', { what: t(targetType === 'listing' ? 'dlisting' : 'dpost') });
    return {
      msg,
      props: {
        'aria-disabled': true,
        title: msg,
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          showToast(msg);
        },
      },
    };
  };

  /**
   * The same grey-with-a-reason for a row the console took down.
   *
   * The author is the one reader left holding it, and they hold it as a reminder: the
   * sentence standing over it says why it left the feed. Every door that would change
   * it, or speak through it, is closed behind them on the server, so this is what keeps
   * the card from offering a button that only answers with an error.
   */
  const suspensionLock = (kind: 'post' | 'listing' | 'comment', status?: string): FeatureLock | null => {
    if (status !== 'hidden' && status !== 'removed') return null;
    const msg = t('suspHold', { what: t(kind === 'listing' ? 'dlisting' : kind === 'comment' ? 'dcomment' : 'dpost') });
    return {
      msg,
      props: {
        'aria-disabled': true,
        title: msg,
        onClick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          showToast(msg);
        },
      },
    };
  };

  /**
   * The order this account still has with the desk, on any post or advert. Coins
   * only leave the wallet when a seat approves, so 300 coins could otherwise carry
   * two 200 coin orders and pay for both; one order at a time is what keeps a
   * pending promise honest about the money standing behind it.
   */
  const pendingPromo = (): Promotion | undefined => {
    const self = currentMe();
    return db.promotions.find(p => p.status === 'pending' && (!self || p.uid === self.id));
  };

  const promoEligible = (promo: Promotion) => {
    const self = currentMe();
    if (!self) return true;
    // The server already chose who this card is for, and it is the lenient judge: a
    // person who never typed an age or a town is not held to the box they left
    // blank. Rebuilding that wall here only hid campaigns a reader had been served —
    // and a paid card that never appears leaves its post to turn up further down the
    // page as an ordinary one, which is how a promotion came to look like a timeline.
    if (promo.country && self.country && self.country !== promo.country) return false;
    // Naming cities stays the wall it is on the server: a payer who bought Kathmandu
    // and Bhaktapur did not buy the person whose town the site never learned.
    const names = promo.cities || [];
    if (names.length && !names.some(c => c.toLowerCase() === (self.city || '').toLowerCase())) return false;
    const age = ageFromDob(self.dob);
    return !age || (age >= promo.ageMin && age <= promo.ageMax);
  };

  /**
   * A reader answered a paid card: they opened the post, or went looking for the
   * person who bought it. The campaign's figures are what its ledger adds up to, so
   * this is a report rather than a write, and the tap must never wait on it. A
   * refused one — a run that ended while the tab was open — leaves a number a beat
   * behind, which is not a thing the reader is owed an error for.
   */
  const trackPromo = (promoId: string, kind: 'click' | 'profile') => {
    if (!promoId) return;
    if (API_ENABLED) {
      void api.post(`/api/promotions/${promoId}/track/`, { event: kind }).catch(() => undefined);
      return;
    }
    setDb(prev => ({
      ...prev,
      promotions: prev.promotions.map(row => row.id !== promoId ? row : {
        ...row,
        clicks: kind === 'click' ? row.clicks + 1 : row.clicks,
        profileVisits: kind === 'profile' ? (row.profileVisits || 0) + 1 : row.profileVisits,
      }),
    }));
  };

  const requestPromotion = async (targetType: 'post' | 'listing', targetId: string, cfg: PromoConfig): Promise<boolean> => {
    const self = currentMe();
    if (!self) return false;
    // Nobody outside the approved followers can see a private account's post, so
    // a promotion there would spend coins on an audience of zero. Same answer the
    // API gives, before the wallet is touched.
    if (self.private) {
      showToast('A private account cannot promote. Turn off the private switch first.');
      return false;
    }
    const pack = db.settings.packages.find(p => p.id === cfg.packageId);
    if (!pack || self.coins < pack.coins) return false;
    // The same wall the API puts up: one order with the desk at a time. Asking here
    // rather than at the door means a member who ticked the box before the desk
    // answered the last order still gets told why nothing was placed.
    if (pendingPromo()) {
      showToast(t('promoQueueHold'));
      return false;
    }
    if (!API_ENABLED) {
      const now = Date.now();
      // An order is only a promise: the coins stay in the wallet and the run has no
      // end date until a seat approves it.
      const promo: Promotion = {
        id: uid(), uid: self.id, targetType, targetId,
        packageId: pack.id, category: cfg.category,
        ageMin: cfg.ageMin, ageMax: cfg.ageMax, country: cfg.country, cities: cfg.cities,
        coins: 0, budget: pack.coins, ts: now, starts: 0, ends: 0,
        status: 'pending', impressions: 0, clicks: 0
      };
      setDb(prev => ({
        ...prev,
        promotions: [promo, ...prev.promotions],
        notifications: [{ id: uid(), uid: 'u_admin', kind: 'promotion', text: `New promotion request from @${self.username}`, href: '/admin', ts: now, read: false }, ...prev.notifications]
      }));
      showToast(t('promoRequested'));
      return true;
    }
    try {
      const row = await api.post<any>('/api/promotions/', {
        target_type: targetType, target_id: targetId, category: cfg.category,
        age_min: cfg.ageMin, age_max: cfg.ageMax, country: cfg.country, cities: cfg.cities,
        package: cfg.packageId,
      });
      merge({ promotions: [mapPromotion(row)] });
      await resync();
      showToast(t('promoRequested'));
      return true;
    } catch (err) {
      showToast(errText(err, 'Promotion could not start.'));
      return false;
    }
  };

  const cancelPromotion = async (id: string) => {
    const promo = db.promotions.find(p => p.id === id);
    if (!promo) return;
    // Two acts wear this one button, and they settle differently. Withdrawing an order
    // the desk never approved hands back nothing because it took nothing; ending a run
    // that was charged spends the whole budget, and the reach it bought is not returned
    // in coins. No door here moves money, so the answer is only ever said, not written.
    const said = promo.status === 'pending' ? t('promoCancelled') : t('promoEndedNoRefund');
    if (!API_ENABLED) {
      const now = Date.now();
      setDb(prev => ({
        ...prev,
        promotions: prev.promotions.map(p => (p.id === id ? { ...p, status: 'ended' as const, ends: now } : p)),
      }));
      showToast(said);
      return;
    }
    try {
      merge({ promotions: [mapPromotion(await api.post<any>(`/api/promotions/${id}/end/`, {}))] });
      await resync();
      showToast(said);
    } catch (err) {
      showToast(errText(err, 'Could not end the promotion.'));
    }
  };

  const setPromotionStatus = async (id: string, action: 'pause' | 'resume') => {
    const promo = db.promotions.find(p => p.id === id);
    if (!promo) return;
    const paint = (status: Promotion['status']) => setDb(prev => ({
      ...prev,
      promotions: prev.promotions.map(p => (p.id === id ? { ...p, status } : p)),
    }));
    paint(action === 'pause' ? 'paused' : 'active');
    if (!API_ENABLED) return;
    try {
      merge({ promotions: [mapPromotion(await api.post<any>(`/api/promotions/${id}/${action}/`, {}))] });
    } catch (err) {
      paint(promo.status);
      showToast(errText(err, 'The promotion could not be updated.'));
    }
  };

  /** Retarget a campaign the payer still holds; the coin figure is not editable. */
  const updatePromotion = async (id: string, patch: PromoTarget): Promise<boolean> => {
    const promo = db.promotions.find(p => p.id === id);
    if (!promo) return false;
    const next: Promotion = {
      ...promo,
      category: patch.category ?? promo.category,
      ageMin: patch.ageMin ?? promo.ageMin,
      ageMax: patch.ageMax ?? promo.ageMax,
      country: patch.country ?? promo.country,
      cities: patch.cities ?? promo.cities ?? [],
    };
    setDb(prev => ({ ...prev, promotions: prev.promotions.map(p => (p.id === id ? next : p)) }));
    if (!API_ENABLED) {
      showToast(t('promoUpdated'));
      return true;
    }
    try {
      merge({
        promotions: [mapPromotion(await api.patch<any>(`/api/promotions/${id}/`, {
          category: next.category, age_min: next.ageMin, age_max: next.ageMax,
          country: next.country, cities: next.cities,
        }))],
      });
      showToast(t('promoUpdated'));
      return true;
    } catch (err) {
      setDb(prev => ({ ...prev, promotions: prev.promotions.map(p => (p.id === id ? promo : p)) }));
      showToast(errText(err, 'The promotion could not be saved.'));
      return false;
    }
  };

  const updateLang = (lang: 'en' | 'ne') => {
    setDb(prev => ({ ...prev, lang }));
    if (typeof window !== 'undefined') localStorage.setItem(LANG_KEY, lang);
  };

  const login = (userId: string) => {
    setDb(prev => ({ ...prev, meId: userId }));
  };

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem(THEME_KEY, next);
      document.documentElement.setAttribute('data-theme', next);
    }
  };

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    if (typeof window !== 'undefined') localStorage.setItem(SOUND_KEY, next ? 'on' : 'off');
    // Turning it back on is the one moment a person wants to hear it, and the click is
    // the gesture the browser was waiting for, so the answer arrives as the sound itself.
    if (next) playChime();
  };

  return (
    <AppContext.Provider
      value={{
        db, setDb, me, isAdmin, isStaff, t, feature, featureLock,
        addPost, updatePost, deletePost, addComment, deleteComment,
        toggleFollow, isFollowing, followState, requestFrom, incomingRequests, acceptRequest, declineRequest, removeFollower, mutualIds, followedIds,
        react, myReaction, reactionCount, reactionMix, reactionPeople, myPostReaction, toggleSave, isSaved, toggleListingSave, isListingSaved,
        sharePost, mayShare, countView, blockUser, unblockUser, isBlocked, blockedIds,
        notify, markAllRead, markRead, sendMessage, editMessage, deleteMessage, deleteConversation, markThreadRead,
        readGroup, createGroup, sendGroupMessage, markGroupRead, groupAdd, groupRemove, groupTransfer, groupLeave,
        groupHide, groupDelete,
        addReport, logAudit,
        requestPromotion, cancelPromotion, activePromo, openPromo, promoLock, suspensionLock, pendingPromo, promoEligible, trackPromo,
        setPromotionStatus, updatePromotion,
        updateLang, login, logout, isAuthenticated,
        saved, refreshSaved, switchAccount, removeSaved,
        theme, toggleTheme,
        sound, toggleSound,
        drawerOpen, openDrawer: () => setDrawerOpen(true), closeDrawer: () => setDrawerOpen(false),
        composerPostId,
        openComposer: (postId = null) => setComposerPostId(postId),
        closeComposer: () => setComposerPostId(undefined),
        createChooserOpen,
        openCreateChooser: () => setCreateChooserOpen(true),
        closeCreateChooser: () => setCreateChooserOpen(false),
        feedTab, setFeedTab,
        toast, showToast, hideToast,
        confirmBox, showConfirm, hideConfirm,
        ready, waking, serverMode, resync, merge,
        signin, signupAccount, verifyCode, resendCode, googleSignIn,
        requestPasswordReset, verifyResetCode, confirmPasswordReset,
        updateProfile, requestAccountDeletion, confirmAccountDeletion, loadPerson, loadEntity,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
