import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions, Image, Linking, Pressable, RefreshControl,
  ScrollView, StyleSheet, Text, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../../../components/Chrome';
import AccountSwitch from '../../../components/AccountSwitch';
import ClipTile from '../../../components/ClipTile';
import CreateChooser from '../../../components/CreateChooser';
import CropSheet, { type CropSheetHandle } from '../../../components/CropSheet';
import FeedSkeleton, { ShimmerClock } from '../../../components/FeedSkeleton';
import Avatar from '../../../components/Avatar';
import Icon from '../../../components/Icon';
import MenuSheet from '../../../components/MenuSheet';
import NoticeBanner from '../../../components/NoticeBanner';
import Popover, { type Anchor } from '../../../components/Popover';
import PostCard from '../../../components/PostCard';
import ShotViewer from '../../../components/ShotViewer';
import SiteFooter from '../../../components/SiteFooter';
import VerifiedBadge from '../../../components/VerifiedBadge';
import { useApp } from '../../../lib/AppContext';
import { API_BASE, ApiError, api, mediaUrl, type Page, type Query } from '../../../lib/api';
import { ago, compact, mapPerson, mapPost, type NoticeRow, type Person, type Post } from '../../../lib/feed';
import { askGraph, cellFor, setGraph, tapFollow, tapUnfollow, useGraphCell } from '../../../lib/graph';
import { takePostDraft, takeProfileDraft } from '../../../lib/draftMedia';
import { COVER_EDGE, pickPicture, refusalOf } from '../../../lib/pickMedia';

/**
 * The public profile, ported from app/u/[username]/ProfileView.tsx at the sizes the
 * phone pass of globals.css settles on: a 220-point banner, the head with the 112
 * disc riding up over it, the three quiet stats, the tab strip, and the shelf the
 * open tab names. Every door here is the site's own, so what this page may read is
 * whatever the server lets this seat read.
 */

type Tab = 'posts' | 'reels' | 'photos' | 'listings' | 'about';
type Order = 'views' | 'latest' | 'oldest';

const POST_PAGE = 10;
const GRID_PAGE = 12;

interface ProfileRow {
  id: number;
  username: string;
  name: string;
  bio?: string;
  avatar_url?: string;
  cover_url?: string;
  location?: string;
  province?: string;
  website?: string;
  phone?: string;
  links?: { label: string; url: string }[];
  verified: boolean;
  is_private: boolean;
  dob?: string;
  country?: string;
  city?: string;
  posts: number;
  followers: number;
  following: number;
  joined?: string;
  locked: boolean;
  notices: NoticeRow[];
}

interface ListingRow {
  id: number;
  title: string;
  price: number;
  location: string;
  status: string;
  created_at: string;
  images: { id: number; url: string; position: number }[];
  promoted: boolean;
}

interface Shelf<T> {
  rows: T[];
  cursor: string | null;
  done: boolean;
  loaded: boolean;
}

const EMPTY: Shelf<never> = { rows: [], cursor: null, done: false, loaded: false };

/**
 * A quiet re-read of a shelf the reader already pulled deeper keeps the tail: the
 * site's refreshing pass lays the newest page over the head and leaves the rows
 * underneath, because a list that shortens under a phone reader throws them to
 * the top of the page.
 */
const restack = <T extends { id: number }>(
  prev: Shelf<T>,
  fresh: T[],
  page: { next_cursor?: string | null; has_more?: boolean },
  size: number,
): Shelf<T> => {
  if (prev.rows.length <= size) return mergeShelf(prev, fresh, page, true);
  const held = new Set(fresh.map(r => r.id));
  return {
    rows: [...fresh, ...prev.rows.slice(size).filter(r => !held.has(r.id))],
    cursor: prev.cursor,
    done: prev.done,
    loaded: true,
  };
};

/** One shelf page lands: a first read replaces the rows, a cursor page appends the new ones. */
const mergeShelf = <T extends { id: number }>(
  prev: Shelf<T>,
  fresh: T[],
  page: { next_cursor?: string | null; has_more?: boolean },
  first: boolean,
): Shelf<T> => {
  if (first) return { rows: fresh, cursor: page.next_cursor || null, done: page.has_more === false, loaded: true };
  const seen = new Set(prev.rows.map(r => r.id));
  return {
    rows: [...prev.rows, ...fresh.filter(r => !seen.has(r.id))],
    cursor: page.next_cursor || null,
    done: page.has_more === false,
    loaded: true,
  };
};

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_NE = ['जनवरी', 'फेब्रुअरी', 'मार्च', 'अप्रिल', 'मे', 'जुन', 'जुलाई', 'अगस्ट', 'सेप्टेम्बर', 'अक्टोबर', 'नोभेम्बर', 'डिसेम्बर'];

const placeOf = (row: ProfileRow): string =>
  [row.city, row.province, row.country].filter(Boolean).join(', ');

/** The month and year a seat joined, written the way the reader's language writes it. */
const monthYear = (iso: string | undefined, lang: 'en' | 'ne'): string => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const months = lang === 'ne' ? MONTHS_NE : MONTHS_EN;
  const year = lang === 'ne' ? String(d.getFullYear()).replace(/\d/g, c => '०१२३४५६७८९'[Number(c)]) : String(d.getFullYear());
  return `${months[d.getMonth()]} ${year}`;
};

const fullDate = (iso: string | undefined, lang: 'en' | 'ne'): string => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const months = lang === 'ne' ? MONTHS_NE : MONTHS_EN;
  const dev = (n: number) => String(n).replace(/\d/g, c => '०१२३४५६७८९'[Number(c)]);
  return lang === 'ne' ? `${dev(d.getDate())} ${months[d.getMonth()]} ${dev(d.getFullYear())}` : `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
};

export default function ProfileScreen() {
  const { me, booted, mode, lang, theme, t } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ username: string }>();
  const username = decodeURIComponent(String(params.username || ''));
  useGraphCell(username);

  const [person, setPerson] = useState<ProfileRow | null>(null);
  const [stage, setStage] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [stats, setStats] = useState({ posts: 0, followers: 0, following: 0 });
  const [tab, setTab] = useState<Tab>('posts');
  const [order, setOrder] = useState<Order>('latest');
  const [posts, setPosts] = useState<Shelf<Post>>(EMPTY);
  const [reels, setReels] = useState<Shelf<Post>>(EMPTY);
  const [photos, setPhotos] = useState<Shelf<Post>>(EMPTY);
  const [listings, setListings] = useState<Shelf<ListingRow>>(EMPTY);
  const [follows, setFollows] = useState<Person[]>([]);
  const [limit, setLimit] = useState(POST_PAGE);
  const [paging, setPaging] = useState(false);
  const [zoom, setZoom] = useState<{ src: string; caption: string; shots?: { src: string; caption: string }[] } | null>(null);
  const [menuAt, setMenuAt] = useState<Anchor | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [toast, setToast] = useState('');
  const menuBtn = useRef<React.ComponentRef<typeof View> | null>(null);
  const scroller = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const cropper = useRef<CropSheetHandle>(null);
  const tabsY = useRef(0);
  const busy = useRef(false);
  const gen = useRef(0);
  /** Shelves live through a quiet re-read of the row, so they count their own resets. */
  const shelfGen = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screen = Dimensions.get('window');

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  const own = !!me && (!!person && me.id === person.id || me.username.toLowerCase() === username.toLowerCase());
  const locked = !!person?.locked;
  const who = !!me || booted;

  /** The profile row and the three numbers over the tabs. A re-read keeps the page up. */
  const loadPerson = useCallback((quiet?: boolean) => {
    if (!username) { setStage('missing'); return; }
    const mine = ++gen.current;
    if (!quiet) setStage('loading');
    api.get<ProfileRow>(`/api/profiles/${username}/`)
      .then(row => {
        if (mine !== gen.current) return;
        setPerson(row);
        setStats({ posts: Number(row.posts) || 0, followers: Number(row.followers) || 0, following: Number(row.following) || 0 });
        setStage('ready');
        if (me) askGraph(row.username);
      })
      .catch((err) => {
        if (mine !== gen.current || quiet) return;
        setStage(err instanceof ApiError && err.status === 404 ? 'missing' : 'error');
      });
  }, [username, me]);

  /** One shelf, read straight through the site's own doors. */
  const pullShelf = useCallback(async (which: Tab, cursor?: string | null, top?: boolean) => {
    if (!username || which === 'about') return;
    const mine = shelfGen.current;
    const first = !cursor;
    busy.current = true;
    setPaging(true);
    const q: Query = {};
    let path = '/api/posts/';
    if (which === 'listings') {
      path = '/api/marketplace/';
      q.seller = username;
    } else {
      q.author = username;
      if (which === 'reels') {
        q.media = 'video';
        if (order !== 'latest') q.order = order;
      } else if (which === 'photos') {
        q.media = 'image';
      }
    }
    if (cursor) q.cursor = cursor;
    try {
      const page = await api.get<Page<Record<string, unknown>>>(path, q);
      if (mine !== shelfGen.current) return;
      if (which === 'listings') {
        const fresh = (page.results || []) as unknown as ListingRow[];
        setListings(prev => (top
          ? restack(prev, fresh, page, GRID_PAGE)
          : mergeShelf(prev, fresh, page, first)));
      } else {
        const fresh = (page.results || []).map(mapPost);
        const size = which === 'posts' ? POST_PAGE : GRID_PAGE;
        const next = (prev: Shelf<Post>) => (top
          ? restack(prev, fresh, page, size)
          : mergeShelf(prev, fresh, page, first));
        if (which === 'posts') setPosts(prev => next(prev));
        else if (which === 'reels') setReels(prev => next(prev));
        else setPhotos(prev => next(prev));
      }
    } catch {
      if (mine !== shelfGen.current) return;
      if (which === 'posts') setPosts(prev => ({ ...prev, loaded: true }));
      else if (which === 'reels') setReels(prev => ({ ...prev, loaded: true }));
      else if (which === 'photos') setPhotos(prev => ({ ...prev, loaded: true }));
      else setListings(prev => ({ ...prev, loaded: true }));
    } finally {
      busy.current = false;
      setPaging(false);
    }
  }, [username, order]);

  // The about tab's five-face preview reads the circle door; a private seat
  // answers an empty page to a stranger, and the card stays off the page.
  const loadFollows = useCallback(() => {
    if (!username) return;
    api.get<Page<Record<string, unknown>>>(`/api/users/${username}/following/`)
      .then(page => setFollows((page.results || []).map(mapPerson)))
      .catch(() => setFollows([]));
  }, [username]);

  /**
   * The row a card took out comes out of every shelf this page holds, and the counter on
   * the head follows it — `removeListRow` and `bumpStats` in the site's `deletePost`. The
   * pictures and the reels are filtered too because a post with a photo on it was standing
   * on the photos grid as well.
   */
  const forget = useCallback((postId: number) => {
    const out = (prev: Shelf<Post>) => ({ ...prev, rows: prev.rows.filter(p => p.id !== postId) });
    setPosts(out);
    setReels(out);
    setPhotos(out);
    setStats(prev => ({ ...prev, posts: Math.max(0, prev.posts - 1) }));
  }, []);

  // A new username resets the page: the row is read again and every shelf,
  // the open tab and the window start over.
  useEffect(() => {
    shelfGen.current += 1;
    loadPerson();
    setTab('posts');
    setOrder('latest');
    setPosts(EMPTY);
    setReels(EMPTY);
    setPhotos(EMPTY);
    setListings(EMPTY);
    setFollows([]);
    setLimit(POST_PAGE);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username]);

  // Posts are read with the page whatever tab is open: the about tab's stats
  // tile counts their rows. So are the listings, because the strip only offers the
  // Market tab once it knows the seller has rows — a shelf read on tap could never be
  // tapped. The reels and the photos wait for their tab, as they do on the site.
  useEffect(() => {
    if (stage !== 'ready') return;
    if (!posts.loaded) void pullShelf('posts');
    if (tab === 'reels' && !reels.loaded) void pullShelf('reels');
    if (tab === 'photos' && !photos.loaded) void pullShelf('photos');
    if (!listings.loaded && !locked) void pullShelf('listings');
    if (tab === 'about' && follows.length === 0 && !locked) loadFollows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, tab, order, locked, posts.loaded, reels.loaded, photos.loaded, listings.loaded, follows.length]);

  // A return to this screen is the site's pull: the row and the open shelf are
  // re-read, so a follow answered elsewhere lands as a number on the stats. A row
  // the editor saved arrives at once, the way the site merges its patch response,
  // and a picture that moved costs the cached shelves their pages.
  const arrivedAt = useRef(0);
  useFocusEffect(useCallback(() => {
    const saved = takeProfileDraft<ProfileRow>(username);
    if (saved) {
      arrivedAt.current = Date.now();
      setPerson(prev => (prev ? { ...prev, ...saved.row } : prev));
      loadPerson(true);
      if (saved.pictures) {
        setPosts(EMPTY);
        setReels(EMPTY);
        setPhotos(EMPTY);
      }
      return;
    }
    // A card the composer saved is folded into the shelves that hold it, which is what
    // `merge({ posts: [mapPost(row)] })` does on the site. A shelf keeps the row only as
    // long as the row still belongs there: an edit that took the video out of a post
    // takes the post out of the reels grid with it.
    const edited = takePostDraft();
    if (edited) {
      arrivedAt.current = Date.now();
      const { row } = edited;
      const stays = (keep: boolean) => (prev: Shelf<Post>) => ({
        ...prev,
        rows: prev.rows.flatMap(p => (p.id !== row.id ? [p] : keep ? [row] : [])),
      });
      setPosts(prev => ({ ...prev, rows: prev.rows.map(p => (p.id === row.id ? row : p)) }));
      const cells = Array.isArray(row.media) ? row.media : [];
      setReels(stays(cells.some(m => m.kind === 'video')));
      setPhotos(stays(cells.some(m => m.kind === 'image')));
      showToast(edited.line);
      return;
    }
    if (Date.now() - arrivedAt.current < 1500) return;
    arrivedAt.current = Date.now();
    loadPerson(true);
    if (tab !== 'about' && !(tab === 'listings' && locked)) void pullShelf(tab, null, true);
    // The market shelf rides the page from the door now, so the wake re-reads it with the
    // rest: an advert written on the market page arrives as a tile here, the way the
    // site's shell pull rebuilds every list the page has mounted.
    if (tab !== 'listings' && !locked) void pullShelf('listings', null, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadPerson, tab, pullShelf, username, locked]));

  const refresh = () => {
    setLimit(tab === 'posts' ? POST_PAGE : GRID_PAGE);
    loadPerson(true);
    if (tab === 'about') loadFollows();
    void pullShelf(tab === 'about' ? 'posts' : tab);
    if (tab !== 'listings' && !locked) void pullShelf('listings');
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 600);
  };

  /**
   * A tap on the Profile tab while standing on one's own page. The re-read is the whole
   * point, and the head of the column is where the counts it re-reads live, so the reader
   * is carried up to it rather than left halfway down their own grid.
   */
  const toHead = () => {
    scroller.current?.scrollTo({ y: 0, animated: false });
    refresh();
  };

  /** The window opens ten rows or twelve tiles at a time, then the cursor is asked. */
  const onEndReached = () => {
    const shelf = tab === 'posts' ? posts : tab === 'reels' ? reels : tab === 'photos' ? photos : listings;
    const page = tab === 'posts' ? POST_PAGE : GRID_PAGE;
    if (limit < shelf.rows.length) {
      setLimit(n => n + page);
      return;
    }
    if (!busy.current && shelf.cursor && !shelf.done) void pullShelf(tab, shelf.cursor);
  };

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) onEndReached();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, posts.rows.length, reels.rows.length, photos.rows.length, listings.rows.length, limit, order]);

  const toggleFollow = async () => {
    if (!me) { router.push('/'); return; }
    const before = cellFor(username)?.follow || 'none';
    if (before === 'pending') {
      await tapUnfollow(username, showToast);
      // A refused withdraw rolls the cell back to pending and has already spoken.
      if (cellFor(username)?.follow !== 'pending') showToast('Follow request cancelled.');
      return;
    }
    if (before === 'following') {
      await tapUnfollow(username, showToast);
      if (cellFor(username)?.follow !== 'following') setStats(s => ({ ...s, followers: Math.max(0, s.followers - 1) }));
      return;
    }
    await tapFollow(username, showToast);
    const now = cellFor(username)?.follow;
    if (now === 'pending') showToast('Follow request sent.');
    else if (now === 'following') setStats(s => ({ ...s, followers: s.followers + 1 }));
  };

  const block = async () => {
    setMenuAt(null);
    const before = cellFor(username);
    setGraph(username, { follow: 'none', blocked: true, follows_me: before?.follows_me });
    try {
      await api.post('/api/blocks/', { username });
      showToast('Blocked. Their posts are out of your feed.');
      loadPerson(true);
      void pullShelf('posts');
    } catch (err) {
      if (before) setGraph(username, before);
      showToast(err instanceof ApiError ? err.detail : 'Could not block.');
    }
  };

  const unblock = async () => {
    setMenuAt(null);
    const before = cellFor(username);
    setGraph(username, { follow: 'none', blocked: false, follows_me: before?.follows_me });
    try {
      await api.del(`/api/blocks/${username}/`);
      showToast('Unblocked.');
      loadPerson(true);
      void pullShelf('posts');
    } catch (err) {
      if (before) setGraph(username, before);
      showToast(err instanceof ApiError ? err.detail : 'Could not unblock.');
    }
  };

  /** The site's share: one link on the clipboard and a word about it. */
  const shareProfile = async () => {
    const url = `${API_BASE}/u/${username}`;
    try {
      await Clipboard.setStringAsync(url);
      showToast(t('linkCopied'));
    } catch {
      showToast(url);
    }
  };

  /**
   * A cover chosen on the phone, framed in the web's own crop sheet, at the web's
   * own 1600 edge, through the same two doors: `POST /api/uploads/` for the bytes
   * and a JSON patch for the row. The server hangs a feed post on a new picture,
   * so every cached shelf starts over.
   */
  const raiseCover = async () => {
    if (coverBusy) return;
    setCoverBusy(true);
    try {
      const got = await pickPicture(COVER_EDGE, 'cover', 10, undefined, (still) =>
        cropper.current?.crop({ ...still, max: COVER_EDGE }) || Promise.resolve(null));
      if (!got) return;
      await api.patch(`/api/profiles/${username}/`, { cover_url: got.url });
      setPerson(prev => (prev ? { ...prev, cover_url: got.url } : prev));
      showToast(t('profileUpdated'));
      loadPerson(true);
      setPosts(EMPTY);
      setReels(EMPTY);
      setPhotos(EMPTY);
    } catch (err) {
      const line = err instanceof ApiError && err.detail
        ? err.detail
        : (err instanceof Error && err.message ? err.message : 'Your cover could not be saved.');
      showToast(line);
    } finally {
      setCoverBusy(false);
    }
  };

  if (stage === 'loading') {
    return (
      <View style={[s.screen, { backgroundColor: theme.paper }]}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <ShimmerClock>
          <ScrollView contentContainerStyle={s.skeletonBody}>
            <FeedSkeleton />
            <FeedSkeleton />
          </ScrollView>
        </ShimmerClock>
      </View>
    );
  }

  if (stage !== 'ready' || !person) {
    return (
      <View style={[s.screen, { backgroundColor: theme.paper }]}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <TopBar
          onDrawer={() => setDrawer(true)}
          onSearch={() => router.push('/search')}
          onBell={() => router.push('/notifications')}
        />
        <View style={s.missing}>
          {stage === 'error' ? (
            <>
              <Text style={[s.missingText, { color: theme.muted }]}>{t('listFailed')}</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => loadPerson()}
                style={[s.retryBtn, { borderColor: theme.line }]}
              >
                <Text allowFontScaling={false} style={[s.retryText, { color: theme.brand }]}>{t('retry')}</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[s.missingText, { color: theme.muted }]}>{t('noUser')}</Text>
              <Pressable accessibilityRole="link" onPress={() => router.push('/search')} hitSlop={8}>
                <Text style={[s.missingLink, { color: theme.brand }]}>{t('search')}</Text>
              </Pressable>
            </>
          )}
        </View>
        <BottomNav
          active={own ? '/me' : '/u'}
          onTab={(key) => {
            if (key === '/') { router.push('/feed'); return; }
            if (key === '/video') { router.push('/video'); return; }
            if (key === '/me') { if (own) { toHead(); return; } if (me) router.push(`/u/${me.username}`); else router.push('/'); return; }
            if (key === '/marketplace') { router.push('/marketplace'); return; }
            if (key === '/messages') { if (me) router.push('/messages'); else router.push('/'); return; }
            openWeb(key);
          }}
        />
        <MenuSheet open={drawer} onClose={() => setDrawer(false)} onToast={showToast} onSignedOut={() => loadPerson(true)} />
        <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
      </View>
    );
  }

  const avatar = mediaUrl(person.avatar_url);
  const cover = mediaUrl(person.cover_url);
  const graph = cellFor(username);
  const fState = graph?.follow || 'none';
  const followsMe = graph?.follows_me === true;
  const blocked = graph?.blocked === true;
  const joined = monthYear(person.joined, lang);
  const location = placeOf(person);
  const phone = (person.phone || '').trim();
  const website = (person.website || '').trim();
  const links = (person.links || []).filter(l => l && /^https?:\/\//.test(l.url || ''));
  const shownPosts = posts.rows.slice(0, limit);
  const shownReels = reels.rows.slice(0, limit);
  const shownPhotos = photos.rows.slice(0, limit);
  const shownListings = listings.rows.slice(0, limit);
  const gridWidth = (screen.width - 24 - 8) / 3;
  const tabKeys: Tab[] = !locked && listings.rows.length > 0
    ? ['posts', 'reels', 'photos', 'listings', 'about']
    : ['posts', 'reels', 'photos', 'about'];

  const followLabel = fState === 'following'
    ? t('unfollow')
    : fState === 'pending' ? t('requested')
      : person.is_private ? t('requestFollow') : followsMe ? t('followBack') : t('follow');

  const openMedia = (postId: number) => router.push(`/post/${postId}`);

  const lockedPanel = (
    <View style={s.lockedPanel}>
      <Icon name="lock" size={30} color={theme.muted} />
      <Text style={[s.lockedText, { color: theme.muted }]}>{t('privateNotice')}</Text>
    </View>
  );

  const skCells = (n: number, tall?: boolean) => (
    <View style={s.grid}>
      {Array.from({ length: n }, (_, i) => (
        <View key={i} style={[s.skCell, { width: gridWidth }, tall ? { height: Math.round(gridWidth * 14 / 9) } : { height: gridWidth }, { backgroundColor: theme.surface }]} />
      ))}
    </View>
  );

  return (
    <View style={[s.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => router.push('/notifications')}
      />

      <ScrollView
        ref={scroller}
        keyboardShouldPersistTaps="always"
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={theme.muted}
            colors={[theme.brand]}
          />
        )}
      >
        {/* The banner. An empty one stays empty, the way the site keeps it. */}
        <View style={s.cover}>
          {cover ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('viewCover')} onPress={() => setZoom({ src: cover, caption: `${person.name || person.username} · ${t('viewCover')}` })} style={StyleSheet.absoluteFill}>
              <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
            </Pressable>
          ) : own ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('uploadCover')}
              onPress={() => void raiseCover()}
              style={[s.coverUpload, { borderColor: theme.line, backgroundColor: theme.tint }]}
            >
              <Icon name="photo" size={30} color={theme.muted} />
              <Text allowFontScaling={false} style={[s.coverUploadText, { color: theme.muted }]}>
                {coverBusy ? t('sending') : t('uploadCover')}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={[s.head, { borderBottomColor: theme.line }]}>
          <View style={[s.avatarWrap, { borderColor: theme.paper }]}>
            {avatar ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t('viewPhoto')} onPress={() => setZoom({ src: avatar, caption: `${person.name || person.username} · ${t('viewPhoto')}` })}>
                <Avatar person={{ id: person.id, name: person.name, username: person.username, avatar: person.avatar_url }} size={112} />
              </Pressable>
            ) : (
              <Avatar person={{ id: person.id, name: person.name, username: person.username }} size={112} />
            )}
          </View>

          {/* The phone pass of `.profile-actions` wraps: the primary button keeps its
              own text width beside Post and Scheduled, and the round icons take the
              line under them. */}
          <View style={s.actions}>
            {own ? (
              <>
                <Pressable accessibilityRole="button" onPress={() => router.push(`/u/${person.username}/edit`)} style={[s.followBtn, s.ownPrimary, { backgroundColor: theme.brand }]}>
                  <Icon name="user" size={16} color={theme.onBrand} />
                  <Text allowFontScaling={false} style={[s.followText, { color: theme.onBrand }]}>{t('editProfile')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => setCreating(true)} style={[s.ghostBtn, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                  <Icon name="plus" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('post')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => router.push('/scheduled')} style={[s.ghostBtn, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                  <Icon name="calendar" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>Scheduled</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t('saved')} onPress={() => router.push('/saved')} style={s.iconBtn} hitSlop={4}>
                  <Icon name="bookmark" size={20} color={theme.ink} />
                </Pressable>
                <AccountSwitch onToast={showToast} />
                <Pressable accessibilityRole="button" accessibilityLabel={t('share')} onPress={() => void shareProfile()} style={s.iconBtn} hitSlop={4}>
                  <Icon name="share" size={20} color={theme.ink} />
                </Pressable>
              </>
            ) : !who ? (
              <View style={[s.wait, { backgroundColor: theme.line }]} />
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void toggleFollow()}
                  style={[s.followBtn, fState === 'none'
                    ? { backgroundColor: theme.brand }
                    : { backgroundColor: theme.surface, borderColor: theme.line }]}
                >
                  <Text
                    allowFontScaling={false}
                    style={[s.followText, { color: fState === 'none' ? theme.onBrand : fState === 'pending' ? theme.muted : theme.ink }]}
                  >
                    {followLabel}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { if (!me) { router.push('/'); return; } router.push(`/messages/${person.username}`); }}
                  style={[s.ghostBtn, { borderColor: theme.line, backgroundColor: theme.paper }]}
                >
                  <Icon name="msg" size={15} color={theme.ink} />
                  <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('message')}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel={t('share')} onPress={() => void shareProfile()} style={s.iconBtn} hitSlop={4}>
                  <Icon name="share" size={20} color={theme.ink} />
                </Pressable>
                <View ref={menuBtn}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="More"
                    onPress={() => { if (menuBtn.current) menuBtn.current.measureInWindow((x, y, w, h) => setMenuAt({ x, y, w, h })); }}
                    style={s.iconBtn}
                    hitSlop={4}
                  >
                    <Icon name="dots" size={20} color={theme.ink} />
                  </Pressable>
                </View>
              </>
            )}
          </View>

          <NoticeBanner notices={person.notices} />

          <View style={s.nameRow}>
            <Text allowFontScaling={false} numberOfLines={1} style={[s.name, { color: theme.ink }]}>
              {person.name || person.username}
            </Text>
            {!!person.verified && <VerifiedBadge size={20} />}
          </View>
          <View style={s.handleRow}>
            <Text allowFontScaling={false} style={[s.handle, { color: theme.muted }]}>
              @{person.username}
            </Text>
            {!!person.is_private && (
              <View style={[s.privateChip, { backgroundColor: theme.tint, borderColor: theme.line }]}>
                <Icon name="lock" size={11} color={theme.muted} />
                <Text allowFontScaling={false} style={[s.privateText, { color: theme.muted }]}>{t('privateAccount')}</Text>
              </View>
            )}
          </View>
          {!!person.bio && <Text style={[s.bio, { color: theme.ink }]}>{person.bio}</Text>}

          {(!!location || !!joined) && (
            <View style={s.meta}>
              {!!location && (
                <View style={[s.chip, { backgroundColor: theme.surface, borderColor: theme.line }]}>
                  <Icon name="globe" size={13} color={theme.muted} />
                  <Text allowFontScaling={false} numberOfLines={1} style={[s.chipText, { color: theme.muted }]}>{location}</Text>
                </View>
              )}
              {!!joined && (
                <View style={[s.chip, { backgroundColor: theme.surface, borderColor: theme.line }]}>
                  <Icon name="calendar" size={13} color={theme.muted} />
                  <Text allowFontScaling={false} style={[s.chipText, { color: theme.muted }]}>{t('joined')} {joined}</Text>
                </View>
              )}
            </View>
          )}

          {/* The three quiet numbers. Posts walks down to the shelf; the circles open their pages. */}
          <View style={s.stats}>
            <Pressable
              accessibilityRole="button"
              onPress={() => { setTab('posts'); scroller.current?.scrollTo({ y: tabsY.current, animated: true }); }}
              hitSlop={4}
              style={s.stat}
            >
              <Text allowFontScaling={false} style={[s.statText, { color: theme.muted }]}>
                <Text style={[s.statNum, { color: theme.red }]}>{compact(stats.posts)}</Text>
                {' '}{t('postsCount')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push(`/u/${person.username}/followers`)}
              hitSlop={4}
              style={s.stat}
            >
              <Text allowFontScaling={false} style={[s.statText, { color: theme.muted }]}>
                <Text style={[s.statNum, { color: theme.red }]}>{compact(stats.followers)}</Text>
                {' '}{t('followers')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="link"
              onPress={() => router.push(`/u/${person.username}/following`)}
              hitSlop={4}
              style={s.stat}
            >
              <Text allowFontScaling={false} style={[s.statText, { color: theme.muted }]}>
                <Text style={[s.statNum, { color: theme.red }]}>{compact(stats.following)}</Text>
                {' '}{t('following')}
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={[s.tabs, { borderBottomColor: theme.line }]} onLayout={e => { tabsY.current = e.nativeEvent.layout.y; }}>
          {tabKeys.map(key => {
            const on = tab === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => { setTab(key); setLimit(key === 'posts' ? POST_PAGE : GRID_PAGE); }}
                style={s.tab}
              >
                <Text
                  allowFontScaling={false}
                  style={[s.tabText, { color: on ? theme.ink : theme.muted }, on ? s.tabOn : null]}
                >
                  {key === 'posts' ? t('postsCount') : key === 'reels' ? t('reels') : key === 'photos' ? t('photos') : key === 'listings' ? t('listings') : t('about')}
                </Text>
                {on && <View style={[s.tabLine, { backgroundColor: theme.brand }]} />}
              </Pressable>
            );
          })}
        </View>

        {tab === 'posts' && (
          <View style={s.posts}>
            {locked ? lockedPanel : shownPosts.length === 0 ? (
              !posts.loaded ? (
                <ShimmerClock><FeedSkeleton /></ShimmerClock>
              ) : (
                <Text style={[s.empty, { color: theme.muted }]}>{t('noPosts')}</Text>
              )
            ) : (
              <>
                {shownPosts.map(post => (
                  <PostCard
                    key={post.id}
                    post={post}
                    onToast={showToast}
                    onNeedSignIn={() => router.push('/')}
                    onBlock={(authorId) => setPosts(prev => ({ ...prev, rows: prev.rows.filter(p => p.authorId !== authorId) }))}
                    onDeleted={forget}
                  />
                ))}
                {paging && <ShimmerClock><FeedSkeleton /></ShimmerClock>}
                <View style={s.sentinel} />
              </>
            )}
          </View>
        )}

        {tab === 'listings' && (
          shownListings.length === 0 ? (
            <Text style={[s.empty, { color: theme.muted }]}>{t('noListings')}</Text>
          ) : (
            <View style={s.market}>
              {shownListings.map(l => {
                const ordered = (l.images || []).slice().sort((a, b) => a.position - b.position);
                const img = ordered[0];
                const held = own && (l.status === 'removed' || l.status === 'hidden');
                const made = new Date(l.created_at);
                const shot = img ? mediaUrl(img.url) : null;
                // The ad's whole shelf, so opening one picture walks to the next the way the
                // listing page's own viewer does.
                const shots = ordered
                  .map(i => mediaUrl(i.url))
                  .filter((u): u is string => !!u)
                  .map(src => ({ src, caption: l.title }));
                return (
                  <Pressable key={l.id} accessibilityRole="button" onPress={() => router.push(`/marketplace/${l.id}`)} style={[s.marketCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                    <View style={[s.marketMedia, { backgroundColor: theme.surface }]}>
                      {img && shot ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={t('viewFull')}
                          onPress={() => setZoom({ src: shot, caption: l.title, shots })}
                          style={StyleSheet.absoluteFill}
                        >
                          <Image source={{ uri: shot }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
                        </Pressable>
                      ) : (
                        <View style={[StyleSheet.absoluteFill, s.marketNoImg]}>
                          <Icon name="store" size={40} color={theme.muted} />
                        </View>
                      )}
                      {l.status === 'sold' && (
                        <View style={s.soldFlag} pointerEvents="none">
                          <Text allowFontScaling={false} style={s.flagText}>{t('sold')}</Text>
                        </View>
                      )}
                      {held && (
                        <View style={[s.heldFlag, { backgroundColor: theme.red }]} pointerEvents="none">
                          <Icon name="flag" size={12} color="#FFFFFF" />
                          <Text allowFontScaling={false} style={s.flagText}>{t('suspended')}</Text>
                        </View>
                      )}
                      {!!l.promoted && l.status === 'active' && (
                        <View style={[s.promotedFlag, { backgroundColor: theme.amber }]} pointerEvents="none">
                          <Icon name="chart" size={12} color={theme.amberInk} />
                          <Text allowFontScaling={false} style={[s.flagText, { color: theme.amberInk }]}>{t('promoted')}</Text>
                        </View>
                      )}
                    </View>
                    <View style={s.marketBody}>
                      <Text allowFontScaling={false} style={[s.marketPrice, { color: theme.ink }]}>NPR {Number(l.price || 0).toLocaleString('en-US')}</Text>
                      <Text allowFontScaling={false} numberOfLines={2} style={[s.marketTitle, { color: theme.ink }]}>{l.title}</Text>
                      <View style={s.marketLoc}>
                        <Icon name="globe" size={12} color={theme.muted} />
                        <Text allowFontScaling={false} numberOfLines={1} style={[s.marketLocText, { color: theme.muted }]}>
                          {l.location}{l.status === 'active' && !Number.isNaN(made.getTime()) ? ` · ${ago(made.getTime(), lang)}` : ''}
                        </Text>
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )
        )}

        {tab === 'reels' && (
          shownReels.length === 0 ? (
            locked ? lockedPanel
              : !reels.loaded ? skCells(6, true)
                : <Text style={[s.empty, { color: theme.muted }]}>{t('noPosts')}</Text>
          ) : (
            <>
              <View style={s.reelSort}>
                {([['views', t('mostViewed')], ['latest', t('latest')], ['oldest', t('oldest')]] as [Order, string][]).map(([key, label]) => {
                  const on = order === key;
                  return (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => { if (order !== key) { setOrder(key); setReels(EMPTY); setLimit(GRID_PAGE); } }}
                      style={[s.sortBtn, on ? { borderBottomColor: theme.brand } : null]}
                    >
                      <Text allowFontScaling={false} style={[s.sortText, { color: on ? theme.ink : theme.muted }]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={s.grid}>
                {shownReels.map(post => {
                  const clip = post.media.find(m => m.kind === 'video');
                  return (
                    <Pressable
                      key={`${post.id}-${clip?.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('reels')} by ${person.name}`}
                      onPress={() => openMedia(post.id)}
                      style={[s.cell, { width: gridWidth, height: Math.round(gridWidth * 14 / 9), backgroundColor: theme.surface }]}
                    >
                      {clip?.src ? (
                        <ClipTile
                          poster
                          src={clip.src}
                          duration={clip.duration}
                          onOpen={() => openMedia(post.id)}
                        />
                      ) : null}
                      <View style={s.cellPlay}>
                        <Icon name="video" size={26} color="#FFFFFF" />
                      </View>
                      {post.views > 0 && (
                        <View style={s.cellViews}>
                          <Text allowFontScaling={false} style={s.cellViewsText}>{compact(post.views)}</Text>
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
              <View style={s.sentinel} />
            </>
          )
        )}

        {tab === 'photos' && (
          shownPhotos.length === 0 ? (
            locked ? lockedPanel
              : !photos.loaded ? skCells(6, true)
                : <Text style={[s.empty, { color: theme.muted }]}>{t('noPosts')}</Text>
          ) : (
            <>
              <View style={s.grid}>
                {/* `resizeMethod` is the difference between this shelf holding a page or
                    ending the app. Without it Android decodes every original at its own
                    size — a phone camera's 12 MP picture is ~48 MB of pixels — and a shelf
                    this long keeps all of them. With it the bitmap is shrunk in native
                    memory on the way in, to the cell's own size. */}
                {shownPhotos.map(post => post.media.filter(m => m.kind === 'image').map(m => (
                  <Pressable
                    key={`${post.id}-${m.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('photos')} by ${person.name}`}
                    onPress={() => openMedia(post.id)}
                    style={[s.cell, { width: gridWidth, height: gridWidth, backgroundColor: theme.surface }]}
                  >
                    <Image source={{ uri: m.src }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize" />
                  </Pressable>
                )))}
              </View>
              <View style={s.sentinel} />
            </>
          )
        )}

        {tab === 'about' && (
          <View style={s.about}>
            <View style={[s.aboutCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
              <View style={s.aboutHead}>
                <Icon name="smile" size={18} color={theme.brand} />
                <Text allowFontScaling={false} style={[s.aboutTitle, { color: theme.ink }]}>{t('bio')}</Text>
              </View>
              <Text style={[s.aboutBody, { color: theme.ink }]}>{person.bio || t('noBio')}</Text>
            </View>

            {(!!location || !!joined || !!person.dob) && (
              <View style={[s.aboutCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                <View style={s.aboutHead}>
                  <Icon name="calendar" size={18} color={theme.brand} />
                  <Text allowFontScaling={false} style={[s.aboutTitle, { color: theme.ink }]}>{t('aboutBasic')}</Text>
                </View>
                <View style={s.aboutList}>
                  {!!location && (
                    <View style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{t('city')}</Text>
                      <Text style={[s.aboutValue, { color: theme.ink }]}>{location}</Text>
                    </View>
                  )}
                  {!!joined && (
                    <View style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{t('joined')}</Text>
                      <Text style={[s.aboutValue, { color: theme.ink }]}>{joined}</Text>
                    </View>
                  )}
                  {!!person.dob && (
                    <View style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{t('dob')}</Text>
                      <Text style={[s.aboutValue, { color: theme.ink }]}>{fullDate(person.dob, lang)}</Text>
                    </View>
                  )}
                </View>
              </View>
            )}

            {(!!phone || !!website) && (
              <View style={[s.aboutCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                <View style={s.aboutHead}>
                  <Icon name="phone" size={18} color={theme.brand} />
                  <Text allowFontScaling={false} style={[s.aboutTitle, { color: theme.ink }]}>{t('aboutContact')}</Text>
                </View>
                <View style={s.aboutList}>
                  {!!phone && (
                    <View style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{t('phone')}</Text>
                      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => { /* nothing to dial with */ })}>
                        <Text style={[s.aboutLink, { color: theme.brand }]}>{phone}</Text>
                      </Pressable>
                    </View>
                  )}
                  {!!website && (
                    <View style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{t('website')}</Text>
                      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(website).catch(() => { /* the address stands */ })}>
                        <Text style={[s.aboutLink, { color: theme.brand }]}>{website.replace(/^https?:\/\//, '')}</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              </View>
            )}

            {links.length > 0 && (
              <View style={[s.aboutCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                <View style={s.aboutHead}>
                  <Icon name="link" size={18} color={theme.brand} />
                  <Text allowFontScaling={false} style={[s.aboutTitle, { color: theme.ink }]}>{t('aboutLinksTitle')}</Text>
                </View>
                <View style={s.aboutList}>
                  {links.map(l => (
                    <View key={l.url} style={s.aboutRow}>
                      <Text allowFontScaling={false} style={[s.aboutLabel, { color: theme.muted }]}>{l.label}</Text>
                      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(l.url).catch(() => { /* the address stands */ })}>
                        <Text style={[s.aboutLink, { color: theme.brand }]}>{l.url.replace(/^https?:\/\//, '')}</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              </View>
            )}

            <View style={[s.aboutStats, { gap: 10 }]}>
              <View style={[s.aboutStat, { backgroundColor: theme.tint }]}>
                <Text allowFontScaling={false} style={[s.aboutStatNum, { color: theme.ink }]}>{posts.rows.length}</Text>
                <Text allowFontScaling={false} style={[s.aboutStatLabel, { color: theme.muted }]}>{t('postsCount')}</Text>
              </View>
              <View style={[s.aboutStat, { backgroundColor: theme.tint }]}>
                <Text allowFontScaling={false} style={[s.aboutStatNum, { color: theme.ink }]}>{compact(stats.followers)}</Text>
                <Text allowFontScaling={false} style={[s.aboutStatLabel, { color: theme.muted }]}>{t('followers')}</Text>
              </View>
              <View style={[s.aboutStat, { backgroundColor: theme.tint }]}>
                <Text allowFontScaling={false} style={[s.aboutStatNum, { color: theme.ink }]}>{compact(stats.following)}</Text>
                <Text allowFontScaling={false} style={[s.aboutStatLabel, { color: theme.muted }]}>{t('following')}</Text>
              </View>
            </View>

            {follows.length > 0 && (
              <View style={[s.aboutCard, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                <View style={s.aboutHead}>
                  <Icon name="users" size={18} color={theme.brand} />
                  <Text allowFontScaling={false} style={[s.aboutTitle, { color: theme.ink }]}>{t('followsPeople')}</Text>
                </View>
                <View style={s.aboutFollows}>
                  {follows.slice(0, 5).map(u => (
                    <Pressable key={u.id} accessibilityRole="link" onPress={() => router.push(`/u/${u.username}`)} style={s.aboutFollow}>
                      <Avatar person={u} size={44} />
                      <Text allowFontScaling={false} numberOfLines={1} style={[s.aboutFollowName, { color: theme.ink }]}>{u.name || u.username}</Text>
                      <Text allowFontScaling={false} numberOfLines={1} style={[s.aboutFollowHandle, { color: theme.muted }]}>@{u.username}</Text>
                    </Pressable>
                  ))}
                </View>
                <Pressable accessibilityRole="link" onPress={() => router.push(`/u/${person.username}/following`)} style={s.aboutMore}>
                  <Text allowFontScaling={false} style={[s.aboutMoreText, { color: theme.brand }]}>{t('seeAllFollowing')}</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        <SiteFooter />
      </ScrollView>

      <BottomNav
        active={own ? '/me' : '/u'}
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/me') { if (own) { toHead(); return; } if (me) router.push(`/u/${me.username}`); else router.push('/'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/'); return; }
          openWeb(key);
        }}
      />
      <MenuSheet open={drawer} onClose={() => setDrawer(false)} onToast={showToast} onSignedOut={() => loadPerson(true)} />
      <CreateChooser visible={creating} onClose={() => setCreating(false)} onToast={showToast} />
      <CropSheet ref={cropper} />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />

      {menuAt && (
        <Popover anchor={menuAt} screen={screen} onClose={() => setMenuAt(null)}>
          <View style={[s.menu, { borderColor: theme.line, backgroundColor: theme.paper }]}>
            {blocked ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void unblock()}
                style={({ pressed }) => [s.menuItem, pressed ? { backgroundColor: theme.tint } : null]}
              >
                <Text style={[s.menuItemText, { color: theme.ink }]}>{t('unblock')}</Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                onPress={() => void block()}
                style={({ pressed }) => [s.menuItem, pressed ? { backgroundColor: theme.tint } : null]}
              >
                <Text style={[s.menuItemText, { color: theme.brand }]}>{t('block')}</Text>
              </Pressable>
            )}
          </View>
        </Popover>
      )}

      {zoom && (
        <ShotViewer
          shots={zoom.shots?.length ? zoom.shots : [{ src: zoom.src, caption: zoom.caption }]}
          onClose={() => setZoom(null)}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  skeletonBody: { padding: 12, gap: 12 },
  retryBtn: { marginTop: 4, paddingVertical: 8, paddingHorizontal: 24, borderRadius: 999, borderWidth: 1 },
  retryText: { fontSize: 13.5, fontWeight: '700' },
  missing: { alignItems: 'center', gap: 10, paddingVertical: 60, paddingHorizontal: 20 },
  missingText: { fontSize: 14 },
  missingLink: { fontSize: 14, fontWeight: '700' },
  cover: {
    height: 220,
    // The deployed phone sheet paints the bare banner white, cover or no cover.
    backgroundColor: '#FFFFFF',
  },
  coverUpload: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 14,
    bottom: 14,
    borderRadius: 16,
    borderWidth: 2,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  coverUploadText: { fontSize: 16, fontWeight: '800' },
  head: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  avatarWrap: {
    marginTop: -48,
    borderRadius: 60,
    borderWidth: 4,
    alignSelf: 'flex-start',
    backgroundColor: 'transparent',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    flexWrap: 'wrap',
  },
  wait: { width: 128, height: 36, borderRadius: 18 },
  // `.profile-actions .follow-btn { flex: 1 }` at the phone width: the primary
  // button takes the room its row has left over.
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: 20,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
    flexGrow: 1,
    flexShrink: 1,
  },
  followText: { fontSize: 13.5, fontWeight: '700' },
  // The site's `flex: 1` grows the primary button into the room its line has left
  // over, but Yoga has no min-content floor: beside Post, Scheduled and the icons
  // that room is never enough for the words, and the button reads as a sliver or,
  // given a whole line, a full-width bar. The owner's button keeps its own text
  // width instead, and the wrapping row places it the way the site's does.
  ownPrimary: { flexGrow: 0, flexShrink: 0 },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  ghostText: { fontSize: 13, fontWeight: '600' },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16 },
  name: { fontSize: 24, fontWeight: '800', lineHeight: 29, flexShrink: 1 },
  handleRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  handle: { fontSize: 13.5 },
  privateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 8,
    paddingVertical: 2,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  privateText: { fontSize: 11, fontWeight: '700' },
  bio: { fontSize: 14, lineHeight: 21, marginTop: 12 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 16 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 8,
    paddingHorizontal: 15,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '100%',
  },
  chipText: { fontSize: 12.5, flexShrink: 1 },
  stats: { flexDirection: 'row', gap: 24, marginTop: 22, flexWrap: 'wrap' },
  stat: { paddingVertical: 6, borderRadius: 8 },
  statText: { fontSize: 13 },
  statNum: { fontSize: 15.5, fontWeight: '800' },
  tabs: { flexDirection: 'row', borderBottomWidth: 1 },
  tab: { flex: 1, paddingVertical: 16, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  tabText: { fontSize: 14, fontWeight: '500' },
  tabOn: { fontWeight: '700' },
  tabLine: { position: 'absolute', bottom: 0, alignSelf: 'center', width: 56, height: 4, borderRadius: 2 },
  posts: { paddingBottom: 24 },
  empty: { paddingVertical: 32, paddingHorizontal: 20, fontSize: 14 },
  lockedPanel: { alignItems: 'center', gap: 10, paddingVertical: 48, paddingHorizontal: 24 },
  lockedText: { fontSize: 14, textAlign: 'center' },
  sentinel: { height: 2 },
  reelSort: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 },
  sortBtn: { paddingBottom: 3, borderBottomWidth: 1, borderBottomColor: 'transparent' },
  sortText: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.3, opacity: 0.85 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    padding: 12,
  },
  cell: { borderRadius: 8, overflow: 'hidden', flexGrow: 0 },
  cellPlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  cellViews: {
    position: 'absolute',
    left: 7,
    bottom: 6,
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(8, 9, 11, 0.6)',
  },
  cellViewsText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  skCell: { borderRadius: 8, flexGrow: 0 },
  market: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    paddingBottom: 28,
  },
  marketCard: {
    width: (Dimensions.get('window').width - 46) / 2,
    borderWidth: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  marketMedia: { aspectRatio: 4 / 3 },
  marketNoImg: { alignItems: 'center', justifyContent: 'center', opacity: 0.5 },
  marketBody: { gap: 4, paddingVertical: 10, paddingHorizontal: 12, paddingBottom: 12 },
  marketPrice: { fontSize: 16, fontWeight: '800' },
  marketTitle: { fontSize: 13, lineHeight: 18 },
  marketLoc: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  marketLocText: { fontSize: 12, flexShrink: 1 },
  soldFlag: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 17, 20, 0.82)',
  },
  heldFlag: {
    position: 'absolute',
    top: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 999,
  },
  promotedFlag: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 999,
  },
  flagText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  about: { flexDirection: 'column', gap: 16, padding: 16 },
  aboutCard: { borderWidth: 1, borderRadius: 16, padding: 20 },
  aboutHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  aboutTitle: { fontSize: 17, fontWeight: '800' },
  aboutBody: { fontSize: 15, lineHeight: 24 },
  aboutList: { gap: 14 },
  aboutRow: { gap: 3 },
  aboutLabel: { fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  aboutValue: { fontSize: 15.5, fontWeight: '500' },
  aboutLink: { fontSize: 15.5, fontWeight: '500' },
  aboutStats: { flexDirection: 'row' },
  aboutStat: { flex: 1, alignItems: 'center', gap: 2, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 6 },
  aboutStatNum: { fontSize: 18, fontWeight: '700', lineHeight: 22 },
  aboutStatLabel: { fontSize: 12 },
  aboutFollows: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  aboutFollow: { width: (Dimensions.get('window').width - 72) / 5, alignItems: 'center', gap: 5, paddingVertical: 10, paddingHorizontal: 4, borderRadius: 12 },
  aboutFollowName: { fontSize: 12, lineHeight: 15, maxWidth: '100%' },
  aboutFollowHandle: { fontSize: 11, maxWidth: '100%' },
  aboutMore: { marginTop: 10, alignSelf: 'flex-start' },
  aboutMoreText: { fontSize: 13, fontWeight: '700' },
  menu: {
    minWidth: 170,
    padding: 5,
    borderRadius: 12,
    borderWidth: 1,
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  menuItem: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 7 },
  menuItemText: { fontSize: 13 },
});
