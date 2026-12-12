import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing, FlatList, Linking, NativeScrollEvent, NativeSyntheticEvent,
  PanResponder, Pressable, RefreshControl, StyleSheet, Text, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BOTTOM_BAR, BottomNav, PostFab, Toast, TopBar,
} from '../components/Chrome';
import FeedSkeleton, { ShimmerClock } from '../components/FeedSkeleton';
import CreateChooser from '../components/CreateChooser';
import MenuSheet from '../components/MenuSheet';
import PostCard from '../components/PostCard';
import { useApp } from '../lib/AppContext';
import { API_BASE, ApiError, api, type Page, type Query } from '../lib/api';
import { mapPost, type Post } from '../lib/feed';
import { readSaves } from '../lib/graph';
import { takePostDraft } from '../lib/draftMedia';
import { pullBadge, startChat } from '../lib/chatStore';
import { bumpNew, clearNew } from '../lib/newCount';
import useAppWake from '../lib/useAppWake';

/**
 * Home, ported from the site's own phone screen: the bar, the two tabs under it,
 * the column of cards, the round Post button and the five-tab menu along the foot.
 * The list pages the way the site pages it — ten rows on screen at a time out of a
 * keyset cursor, and page one re-read every time the reader comes back to this screen.
 */

type Tab = 'foryou' | 'following';

const PAGE = 10;

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList) as unknown as <T>(props: React.ComponentProps<typeof FlatList<T>> & { ref?: React.Ref<FlatList<T>> }) => React.ReactElement;

interface List {
  rows: Post[];
  cursor: string | null;
  done: boolean;
  /** How many rows the newest page-one answer laid down. */
  head: number;
  /** Past page one has been pulled, so a top-up must not rewind the reader. */
  deep: boolean;
}

const EMPTY: List = { rows: [], cursor: null, done: false, head: 0, deep: false };

const rowKey = (item: Post): string => String(item.id);

/** Moderation can take a row down after the page carrying it was written. */
const live = (row: Record<string, unknown>): boolean =>
  row.status !== 'hidden' && row.status !== 'removed';

const query = (tab: Tab, cursor: string | null): Query => ({
  following: tab === 'following' ? 1 : undefined,
  cursor: cursor || undefined,
});

/** The band the feed shows in place of rows: one line of muted copy and one door. */
function Notice({
  message, action, onAction, button,
}: {
  message: string;
  action: string;
  onAction: () => void;
  /** The retry sits in a pill; the doors to a page stay plain links. */
  button?: boolean;
}) {
  const { theme } = useApp();
  return (
    <View style={s.notice}>
      <Text style={[s.noticeText, { color: theme.muted }]}>{message}</Text>
      <Pressable
        accessibilityRole={button ? 'button' : 'link'}
        onPress={onAction}
        hitSlop={8}
        style={button ? [s.ghost, { borderColor: theme.line, backgroundColor: theme.paper }] : s.link}
      >
        <Text
          allowFontScaling={false}
          style={button ? [s.ghostText, { color: theme.ink }] : [s.linkText, { color: theme.brand }]}
        >
          {action}
        </Text>
      </Pressable>
    </View>
  );
}

/**
 * The page-two wait: the same grey rows the site shows while the next page is on the
 * wire. The band that crosses them travels a fixed distance and is clipped by the row,
 * so nothing measures itself and re-lays out mid-sweep, which is what used to shatter
 * the list when the row that landed was taller than the one it replaced.
 */
function MoreRows() {
  return (
    <ShimmerClock>
      <FeedSkeleton />
    </ShimmerClock>
  );
}

export default function FeedScreen() {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>('foryou');
  const [list, setList] = useState<List>(EMPTY);
  const [filling, setFilling] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [lifted, setLifted] = useState(false);
  const [compact, setCompact] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState('');
  /** The composer publishes from its own screen and sends the words along. */
  const params = useLocalSearchParams<{ flashed?: string }>();
  /** The Following tab answered empty, and this seat does follow people. */
  const [quiet, setQuiet] = useState(false);

  const listRef = useRef(list);
  listRef.current = list;
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const busy = useRef(false);
  const gen = useRef(0);
  const pulledAt = useRef(0);
  const lastY = useRef(0);
  const thin = useRef(new Animated.Value(0)).current;
  const flat = useRef<FlatList<Post>>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const windowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (windowTimer.current) clearTimeout(windowTimer.current);
  }, []);

  useEffect(() => {
    if (params.flashed) showToast(String(params.flashed));
  }, [params.flashed, showToast]);

  // A fresh seat owns a fresh count; the beat the badges run on belongs to the chrome.
  useEffect(() => {
    if (!me) return;
    startChat(String(me.id));
    void pullBadge();
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  /**
   * Page one. A rewrite trades the rows for the skeleton, which is what releasing a
   * pull reads as; anything else is the quiet re-read on arrival, which lays the newest
   * rows on top and leaves the deeper pages the reader pulled underneath them.
   */
  const pull = useCallback(async (rewrite: boolean) => {
    const mine = ++gen.current;
    const want = tabRef.current;
    pulledAt.current = Date.now();
    busy.current = true;
    if (rewrite) { setFilling(true); setError(''); } else setRefreshing(true);
    try {
      const page = await api.get<Page<Record<string, unknown>>>('/api/feed/', query(want, null));
      if (mine !== gen.current || want !== tabRef.current) return;
      const fresh = (page.results || []).filter(live).map(mapPost);
      const before = listRef.current;
      const topped = !rewrite && before.deep;
      const kept = topped
        ? before.rows.slice(before.head).filter(p => !fresh.some(f => f.id === p.id))
        : [];
      setList({
        rows: [...fresh, ...kept],
        cursor: topped ? before.cursor : (page.next_cursor || null),
        done: topped ? before.done : page.has_more === false,
        head: fresh.length,
        deep: rewrite ? false : before.deep,
      });
      // A quiet re-read finds rows this reader has never seen. Away from the top they
      // are news; a pull-and-rewrite is an explicit looking, so it never counts.
      if (!rewrite && lastY.current > 24) {
        const seen = new Set(before.rows.map(p => p.id));
        bumpNew('feed', fresh.reduce((n, p) => (seen.has(p.id) ? n : n + 1), 0));
      }
      setError('');
      if (want === 'following' && !fresh.length && me?.username) {
        api.get<Record<string, unknown>>(`/api/profiles/${me.username}/`)
          .then(row => setQuiet(Number((row || {}).following as number) > 0))
          .catch(() => setQuiet(false));
      }
    } catch (err) {
      if (mine !== gen.current) return;
      setError(err instanceof ApiError ? err.detail : t('listFailed'));
    } finally {
      if (mine === gen.current) {
        setFilling(false);
        setRefreshing(false);
      }
      busy.current = false;
    }
  }, [me, t]);

  /** The next keyset page, laid underneath what the reader already has. */
  const more = useCallback(async () => {
    const before = listRef.current;
    if (busy.current || before.done || !before.cursor) return;
    const mine = gen.current;
    const want = tabRef.current;
    busy.current = true;
    setLoadingMore(true);
    try {
      const page = await api.get<Page<Record<string, unknown>>>('/api/feed/', query(want, before.cursor));
      if (mine !== gen.current || want !== tabRef.current) return;
      const seen = new Set(before.rows.map(p => p.id));
      const fresh = (page.results || []).filter(live).filter(p => !seen.has(Number(p.id)));
      setList({
        rows: [...before.rows, ...fresh.map(mapPost)],
        cursor: page.next_cursor || null,
        done: page.has_more === false,
        head: before.head,
        deep: true,
      });
    } catch { /* a page that will not land leaves the rows the reader is on */ } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, []);

  // A new reading from the top: what a tab switch means, and what releasing a pull
  // means. The saved shelf rides along, because a card's bookmark has no flag of its own.
  useEffect(() => {
    setList(EMPTY);
    listRef.current = EMPTY;
    setLimit(PAGE);
    setError('');
    setQuiet(false);
    setFilling(true);
    if (me) readSaves();
    void pull(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, me?.id]);

  // Every arrival at Home is a fresh reading rather than a replay of the ids the last
  // visit left behind. A cold open has already asked, so only a return re-pulls.
  useFocusEffect(useCallback(() => {
    // A card the composer just saved is painted with the row the server answered, the way
    // the site folds its patch response into the open list, and this arrival is the fresh
    // reading — a re-pull would shuffle page one under the reader for nothing.
    const saved = takePostDraft();
    if (saved) {
      setList(prev => ({ ...prev, rows: prev.rows.map(p => (p.id === saved.row.id ? saved.row : p)) }));
      showToast(saved.line);
      return;
    }
    if (Date.now() - pulledAt.current < 1500) return;
    flat.current?.scrollToOffset({ offset: 0, animated: false });
    lastY.current = 0;
    clearNew('feed');
    void pull(false);
  }, [pull, showToast]));

  // Coming back to the app from another one is the site's tab wake, and it gets the
  // same answer: page one is re-read, so a like or a comment that landed while the app
  // sat in the background arrives as a number on the card rather than only as a row in
  // a thread somebody has to open. The reader is carried up with it, because the point
  // of waking on the newest rows is to be looking at them.
  const wokeAt = useAppWake();
  useEffect(() => {
    if (!wokeAt || Date.now() - pulledAt.current < 1500) return;
    flat.current?.scrollToOffset({ offset: 0, animated: false });
    lastY.current = 0;
    clearNew('feed');
    void pull(false);
  }, [wokeAt, pull]);

  // Once the reader is past the first card the tabs thin out, and every point they
  // save is a point of post. The animation uses the native driver so it runs on the
  // UI thread instead of competing with the JS thread during scroll.
  useEffect(() => {
    Animated.timing(thin, {
      toValue: lifted ? 1 : 0,
      duration: 180,
      easing: Easing.ease,
      useNativeDriver: true,
    }).start();
  }, [lifted, thin]);

  // The scroll handler fires up to 60 times a second. Updating React state on every
  // frame re-renders the whole screen. The refs track the last value we committed so
  // we only call setState when the answer actually changes.
  const liftedRef = useRef(false);
  const compactRef = useRef(false);
  const onScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { y: thin } } }],
    {
      useNativeDriver: true,
      listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const y = e.nativeEvent.contentOffset.y;
        const nowLifted = y > 24;
        if (nowLifted !== liftedRef.current) {
          liftedRef.current = nowLifted;
          setLifted(nowLifted);
        }
        if (y < 24) {
          if (compactRef.current) {
            compactRef.current = false;
            setCompact(false);
          }
          lastY.current = y;
          clearNew('feed');
        } else if (Math.abs(y - lastY.current) >= 6) {
          const nowCompact = y > lastY.current;
          if (nowCompact !== compactRef.current) {
            compactRef.current = nowCompact;
            setCompact(nowCompact);
          }
          lastY.current = y;
        }
      },
    },
  ), [thin]);

  // Two things happen at the seam. The window opens over rows already in hand, which
  // costs no network and so shows no loader, and the cursor is asked for the page
  // after them while the reader still has rows to walk through. Asking only after the
  // window had eaten every fetched row is what made a normal scroll stop and wait.
  const onEndReached = useCallback(() => {
    const before = listRef.current;
    if (limit < before.rows.length) {
      if (windowTimer.current) clearTimeout(windowTimer.current);
      windowTimer.current = setTimeout(() => {
        windowTimer.current = null;
        setLimit(l => Math.min(before.rows.length, l + PAGE));
      }, 180);
    }
    if (!before.done && before.rows.length - limit < PAGE * 2) void more();
  }, [limit, more]);

  const refresh = useCallback(() => {
    flat.current?.scrollToOffset({ offset: 0, animated: false });
    setLimit(PAGE);
    void pull(true);
  }, [pull]);

  const signIn = useCallback(() => router.push('/'), [router]);
  const dropAuthor = useCallback((authorId: number) => {
    setList(prev => ({ ...prev, rows: prev.rows.filter(p => p.authorId !== authorId) }));
  }, []);
  const forget = useCallback((postId: number) => {
    setList(prev => ({ ...prev, rows: prev.rows.filter(p => p.id !== postId) }));
  }, []);

  // The bars are memoised, so the screen has to hand them the same callbacks on every
  // render: a fresh arrow each time the scroll flips `compact` repainted the whole chrome
  // mid-gesture, which is the jank a thumb feels. The same goes for the list's own props,
  // where a new style array or a new refresh control re-laid the column out for nothing.
  const openDrawer = useCallback(() => setDrawer(true), []);
  const closeDrawer = useCallback(() => setDrawer(false), []);
  const openSearch = useCallback(() => router.push('/search'), [router]);
  const openBell = useCallback(() => router.push('/notifications'), [router]);
  const fabPress = useCallback(() => { if (me) setCreating(true); else signIn(); }, [me, signIn]);
  const closeCreating = useCallback(() => setCreating(false), []);
  const closeToast = useCallback(() => setToast(''), []);
  const signedOut = useCallback(() => { void pull(true); }, [pull]);
  const onTab = useCallback((key: string) => {
    // The tab the reader is standing on is the page's own refresh: back to the
    // head of the shelf and a new reading of page one.
    if (key === '/') { refresh(); return; }
    if (key === '/video') { router.push('/video'); return; }
    if (key === '/messages') { if (me) router.push('/messages'); else signIn(); return; }
    if (key === '/me') { if (me) router.push(`/u/${me.username}`); else signIn(); return; }
    if (key === '/marketplace') { router.push('/marketplace'); return; }
    if (key !== '/') openWeb(key);
  }, [me, refresh, router, signIn, openWeb]);
  const listPad = useMemo(
    () => [s.list, { paddingBottom: BOTTOM_BAR + insets.bottom + 12 }],
    [insets.bottom],
  );
  const refreshControl = useMemo(() => (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={refresh}
      tintColor={theme.muted}
      colors={[theme.brand]}
    />
  ), [refreshing, refresh, theme.muted, theme.brand]);
  // The card is memoised, so the row builder itself has to hold still while the
  // list scrolls; otherwise every frame re-renders every card on screen.
  const rowFor = useCallback(({ item }: { item: Post }) => (
    <PostCard post={item} onToast={showToast} onNeedSignIn={signIn} onBlock={dropAuthor} onDeleted={forget} />
  ), [showToast, signIn, dropAuthor, forget]);
  // A stable slice: FlatList compares its data by identity, and a fresh array every
  // render hands every row to a new props object.
  const rows = useMemo(() => list.rows.slice(0, limit), [list.rows, limit]);
  const fillingList = filling && rows.length === 0;
  const hasMore = limit < list.rows.length || !list.done;

  // A horizontal swipe on the tab bar switches between For You and Following.
  // The FlatList owns vertical scroll, so the responder lives on the tabs row
  // instead and only fires when the horizontal distance is clearly dominant.
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
    onPanResponderTerminationRequest: () => false,
    onPanResponderRelease: (_, g) => {
      if (Math.abs(g.dx) < 50) return;
      if (g.dx < 0 && tabRef.current === 'foryou') setTab('following');
      else if (g.dx > 0 && tabRef.current === 'following') setTab('foryou');
    },
  }), []);

  const empty = () => {
    if (tab === 'following' && !me) {
      return <Notice message={t('followingSignIn')} action={t('signIn')} onAction={signIn} />;
    }
    if (error) {
      return <Notice message={error} action={t('retry')} onAction={() => void pull(true)} button />;
    }
    if (fillingList) {
      return (
        <ShimmerClock>
          <FeedSkeleton />
          <FeedSkeleton />
        </ShimmerClock>
      );
    }
    return (
      <Notice
        message={tab === 'following' && quiet ? t('followingQuiet') : t('followingEmpty')}
        action={t('findPeople')}
        onAction={() => router.push('/search')}
      />
    );
  };

  const footer = () => {
    if (fillingList) return undefined;
    if (loadingMore && hasMore) return <MoreRows />;
    if (!me && list.done && rows.length && !error) {
      return <Notice message={t('keepReading')} action={t('signIn')} onAction={signIn} />;
    }
    return rows.length ? <View style={s.sentinel} /> : undefined;
  };

  return (
    <View style={[s.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={openDrawer}
        onSearch={openSearch}
        onBell={openBell}
      />

      {/* The tabs belong under the bar and stay there while the column scrolls beneath. */}
      <View style={[s.tabs, { borderBottomColor: theme.line }]} {...swipe.panHandlers}>
        {(['foryou', 'following'] as Tab[]).map(key => {
          const on = tab === key;
          return (
            <View key={key} style={[s.tab, { paddingTop: 10, paddingBottom: 10 }]}>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => setTab(key)}
                style={({ pressed }) => [s.tabHit, pressed ? { backgroundColor: theme.tint } : undefined]}
              >
                <Text
                  allowFontScaling={false}
                  style={[s.tabText, { color: on ? theme.ink : theme.muted }, on ? s.tabOn : null]}
                >
                  {key === 'foryou' ? t('forYou') : t('following')}
                </Text>
              </Pressable>
              {on && <View style={[s.tabLine, { backgroundColor: theme.brand }]} />}
            </View>
          );
        })}
      </View>

      <AnimatedFlatList
        ref={flat}
        data={rows}
        keyExtractor={rowKey}
        renderItem={rowFor}
        contentContainerStyle={listPad}
        // A modal above this list is still a React child of it, so Android's default
        // tap-to-dismiss had this scroller eating the first tap in a comment sheet and
        // dropping the keyboard. The site's sheets sit outside the feed's scroller.
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onEndReached={onEndReached}
        // A feed card is taller than the screen on a phone, so half a viewport of
        // runway is one row of warning. Two and a half is the length the reader
        // walks while the next page is already on its way.
        onEndReachedThreshold={2.5}
        // Scrolling back up pulled every row leaving the band off the tree, and the
        // card that came back replayed its own mount: image boxes re-measured, captions
        // re-wrapped. A wider band plus a slower recycle batch keeps the rows that were
        // just on screen where they are.
        initialNumToRender={5}
        maxToRenderPerBatch={2}
        updateCellsBatchingPeriod={120}
        // Eight screens of rows is four either side of the reader. Coming down fills
        // a window that is already mounted; coming back up re-creates rows the window
        // dropped, and that recreate mid-gesture is the lag the reader feels on the
        // way up and never on the way down. Fifteen was a feed of mounted pictures the
        // scroll dragged along every frame; the clips' decoder gate at 0.4 of a screen
        // is what makes a window this wide affordable at all.
        windowSize={8}
        removeClippedSubviews={false}
        ListEmptyComponent={empty()}
        ListFooterComponent={footer()}
        refreshControl={refreshControl}
      />

      <PostFab compact={compact} onPress={fabPress} />
      <BottomNav active="/" onTab={onTab} />
      <MenuSheet
        open={drawer}
        onClose={closeDrawer}
        onToast={showToast}
        onSignedOut={signedOut}
      />
      <CreateChooser visible={creating} onClose={closeCreating} onToast={showToast} />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={closeToast} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  tabs: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    backgroundColor: 'transparent',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  // No flex here: the tab column sizes itself to its content, and a child told to
  // fill an auto-height parent resolves to nothing, which is why the strip was blank.
  tabHit: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  tabText: { fontSize: 14, fontWeight: '500' },
  tabOn: { fontWeight: '700' },
  tabLine: {
    position: 'absolute',
    bottom: 0,
    alignSelf: 'center',
    width: 56,
    height: 4,
    borderRadius: 2,
  },
  list: { flexGrow: 1 },
  notice: {
    paddingVertical: 32,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 12,
  },
  noticeText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  link: { paddingVertical: 4 },
  linkText: { fontSize: 14, fontWeight: '600' },
  ghost: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9999,
    borderWidth: 1,
  },
  ghostText: { fontSize: 13, fontWeight: '600' },
  sentinel: { height: 2 },
});
