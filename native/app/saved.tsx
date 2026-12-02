import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions, Image, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../components/Chrome';
import FeedSkeleton, { ShimmerClock, SkeletonBar } from '../components/FeedSkeleton';
import Icon from '../components/Icon';
import MenuSheet from '../components/MenuSheet';
import PostCard from '../components/PostCard';
import { useApp } from '../lib/AppContext';
import { API_BASE, api, type Page, type Query } from '../lib/api';
import { ago, mapPost, type Post } from '../lib/feed';
import { onPostUnsave, rememberSaves } from '../lib/graph';
import { mapListing, onListingUnsave, rememberListings, type Listing } from '../lib/market';
import useAppWake from '../lib/useAppWake';

/**
 * The bookmark shelf, page for page from the site's /saved: the offers this seat kept
 * first, then the posts, each in its own column and each paged on its own.
 *
 * Saving is a keyset list of its own on the server — the rows come back already
 * resolved, in the order they were saved, and a row somebody took down never arrives.
 * A bookmark lifted off a card pulls its row out of the list here the way the site's
 * `removeListRow` does, rather than waiting for the next re-read.
 */

/** The windows the site opens: eight offers at a time, ten posts. */
const OFFER_WINDOW = 8;
const POST_WINDOW = 10;
const GAP = 10;
const SIDE = 12;
const CARD_W = (Dimensions.get('window').width - SIDE * 2 - GAP) / 2;

interface Shelf<T> {
  rows: T[];
  cursor: string | null;
  done: boolean;
  /** The first answer arrived, so an empty shelf is not merely an unread one. */
  loaded: boolean;
  failed: boolean;
}

const BLANK = { cursor: null, done: false, loaded: false, failed: false };

const offersOf = (): Shelf<Listing> => ({ ...BLANK, rows: [] });
const postsOf = (): Shelf<Post> => ({ ...BLANK, rows: [] });

export default function SavedScreen() {
  const { me, lang, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [offers, setOffers] = useState<Shelf<Listing>>(offersOf);
  const [kept, setKept] = useState<Shelf<Post>>(postsOf);
  const [offerLimit, setOfferLimit] = useState(OFFER_WINDOW);
  const [postLimit, setPostLimit] = useState(POST_WINDOW);
  const [offerFilling, setOfferFilling] = useState(true);
  const [postFilling, setPostFilling] = useState(true);
  const [offerPending, setOfferPending] = useState(false);
  const [postPending, setPostPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState('');

  const gen = useRef(0);
  const busy = useRef({ offers: false, posts: false });
  const pulledAt = useRef(0);
  const windowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (windowTimer.current) clearTimeout(windowTimer.current);
  }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  /** One keyset page of one shelf. The two cursors are unrelated, so they never share a call. */
  const pull = useCallback(async (kind: 'offers' | 'posts', next: string | null) => {
    const mine = gen.current;
    const stamp = Date.now();
    pulledAt.current = stamp;
    busy.current[kind] = true;
    const settling = next === null;
    if (kind === 'offers') {
      if (settling) setOfferFilling(true);
    } else if (settling) {
      setPostFilling(true);
    }
    const q: Query = next ? { cursor: next } : {};
    const path = kind === 'offers' ? '/api/saved/listings/' : '/api/saved/posts/';
    try {
      const page = await api.get<Page<Record<string, unknown>>>(path, q);
      if (mine !== gen.current) return;
      if (kind === 'offers') {
        const rows = (page.results || []).map(mapListing).filter(l => l.status !== 'removed');
        // The detail page paints an offer from the rows this session has read.
        rememberListings(rows);
        setOffers(prev => {
          const before = next && prev.loaded ? prev.rows : [];
          const seen = new Set(before.map(r => r.id));
          return {
            rows: [...before, ...rows.filter(r => !seen.has(r.id))],
            cursor: page.next_cursor || null,
            done: page.has_more === false,
            loaded: true,
            failed: false,
          };
        });
      } else {
        const rows = (page.results || []).map(mapPost).filter(p => p.status === 'live');
        // Every row this door answers for is saved, so the cards on it say so.
        rememberSaves(rows.map(r => r.id));
        setKept(prev => {
          const before = next && prev.loaded ? prev.rows : [];
          const seen = new Set(before.map(r => r.id));
          return {
            rows: [...before, ...rows.filter(r => !seen.has(r.id))],
            cursor: page.next_cursor || null,
            done: page.has_more === false,
            loaded: true,
            failed: false,
          };
        });
      }
    } catch {
      if (mine === gen.current) {
        if (kind === 'offers') setOffers(prev => ({ ...prev, loaded: true, failed: true }));
        else setKept(prev => ({ ...prev, loaded: true, failed: true }));
      }
    } finally {
      busy.current[kind] = false;
      if (mine === gen.current) {
        if (kind === 'offers') setOfferFilling(false); else setPostFilling(false);
        if (!busy.current.offers && !busy.current.posts) setRefreshing(false);
      }
    }
  }, []);

  /** Both shelves from the top, the way the site's two lists answer on arrival. */
  const reRead = useCallback((pulling: boolean) => {
    if (!me) return;
    if (!pulling && Date.now() - pulledAt.current < 1500) return;
    gen.current += 1;
    setRefreshing(true);
    void pull('offers', null);
    void pull('posts', null);
  }, [me, pull]);

  // A seat that does not exist has no shelf to read; the door to sign in is the page.
  useEffect(() => {
    gen.current += 1;
    setOffers(offersOf());
    setKept(postsOf());
    setOfferLimit(OFFER_WINDOW);
    setPostLimit(POST_WINDOW);
    setOfferFilling(!!me);
    setPostFilling(!!me);
    if (me) {
      setRefreshing(true);
      void pull('offers', null);
      void pull('posts', null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!me]);

  useFocusEffect(useCallback(() => { reRead(false); }, [reRead]));

  const wokeAt = useAppWake();
  useEffect(() => {
    if (!wokeAt) return;
    reRead(false);
  }, [wokeAt, reRead]);

  // A bookmark lifted on the card, or on the offer's own page, takes the row out from
  // under the reader instead of leaving a saved page holding an unsaved row.
  useEffect(() => {
    const offPosts = onPostUnsave((id) => setKept(prev => ({ ...prev, rows: prev.rows.filter(p => p.id !== id) })));
    const offOffers = onListingUnsave((id) => setOffers(prev => ({ ...prev, rows: prev.rows.filter(l => l.id !== id) })));
    return () => { offPosts(); offOffers(); };
  }, []);

  /** The seam under the shelf: the offers give way first, since they sit above the posts. */
  const step = useCallback(() => {
    if (!me || offerPending || postPending) return;
    if (offerLimit < offers.rows.length) {
      setOfferPending(true);
      windowTimer.current = setTimeout(() => {
        setOfferLimit(l => Math.min(offers.rows.length, l + OFFER_WINDOW));
        setOfferPending(false);
      }, 180);
      return;
    }
    if (offers.loaded && !offers.done && offers.cursor && !busy.current.offers) {
      void pull('offers', offers.cursor);
      return;
    }
    if (postLimit < kept.rows.length) {
      setPostPending(true);
      windowTimer.current = setTimeout(() => {
        setPostLimit(l => Math.min(kept.rows.length, l + POST_WINDOW));
        setPostPending(false);
      }, 180);
      return;
    }
    if (kept.loaded && !kept.done && kept.cursor && !busy.current.posts) void pull('posts', kept.cursor);
  }, [
    kept.cursor, kept.done, kept.loaded, kept.rows.length, me, offerLimit, offerPending,
    offers.cursor, offers.done, offers.loaded, offers.rows.length, postLimit, postPending, pull,
  ]);

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) step();
  }, [step]);

  const shownOffers = offers.rows.slice(0, offerLimit);
  const shownPosts = kept.rows.slice(0, postLimit);
  const moreOffers = offerLimit < offers.rows.length || !offers.done;
  const morePosts = postLimit < kept.rows.length || !kept.done;
  const nothing = offers.loaded && kept.loaded && offers.rows.length === 0 && kept.rows.length === 0;

  const offerCard = (item: Listing) => {
    const img = item.media.find(m => m.src);
    const boosted = item.promoted && item.status === 'active';
    return (
      <Pressable
        key={item.id}
        accessibilityRole="link"
        accessibilityLabel={item.title}
        onPress={() => router.push(`/marketplace/${item.id}`)}
        style={({ pressed }) => [st.card, { borderColor: theme.line, backgroundColor: theme.paper }, pressed ? { opacity: 0.85 } : null]}
      >
        <View style={[st.media, { backgroundColor: theme.surface }]}>
          {img ? (
            <Image source={{ uri: img.src }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <View style={[StyleSheet.absoluteFill, st.noImg]}>
              <Icon name="store" size={40} color={theme.muted} />
            </View>
          )}
          {item.status === 'sold' && (
            <View style={st.sold}>
              <Text allowFontScaling={false} style={st.soldText}>{t('sold')}</Text>
            </View>
          )}
          {boosted && (
            <View style={[st.promoted, { backgroundColor: theme.amber }]}>
              <Icon name="chart" size={12} color={theme.ink} />
              <Text allowFontScaling={false} style={[st.promotedText, { color: theme.ink }]}>{t('promoted')}</Text>
            </View>
          )}
        </View>
        <View style={st.body}>
          <Text allowFontScaling={false} style={[st.price, { color: theme.ink }]}>
            NPR {item.price.toLocaleString('en-US')}
          </Text>
          <Text allowFontScaling={false} numberOfLines={2} style={[st.title, { color: theme.ink }]}>
            {item.title}
          </Text>
          <View style={st.loc}>
            <Icon name="globe" size={12} color={theme.muted} />
            <Text allowFontScaling={false} numberOfLines={1} style={[st.locText, { color: theme.muted }]}>
              {item.location}
              {/* An advert carries no age, same as a promoted post. */}
              {!boosted ? ` · ${ago(item.ts, lang)}` : ''}
            </Text>
          </View>
        </View>
      </Pressable>
    );
  };

  const skCard = (id: number) => (
    <View key={id} style={[st.card, { borderColor: theme.line, backgroundColor: theme.paper }]}>
      <SkeletonBar width="100%" height={CARD_W * 0.75} round={0} />
      <View style={st.body}>
        <SkeletonBar width="46%" height={14} />
        <SkeletonBar width="86%" height={11} />
      </View>
    </View>
  );

  const body = () => {
    if (!me) {
      // `.feed-empty`: the shelf belongs to a seat, and this reader is not one yet.
      return (
        <View style={st.notice}>
          <Text allowFontScaling={false} style={[st.noticeText, { color: theme.muted }]}>{t('needLogin')}</Text>
          <Pressable accessibilityRole="link" onPress={() => router.push('/')} hitSlop={8}>
            <Text allowFontScaling={false} style={[st.noticeLink, { color: theme.brand }]}>{t('signIn')}</Text>
          </Pressable>
        </View>
      );
    }
    if (nothing) {
      return (
        <View style={st.empty}>
          <View style={[st.emptyIcon, { backgroundColor: theme.brandTint }]}>
            <Icon name="bookmark" size={34} color={theme.brand} />
          </View>
          <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('noSaved')}</Text>
          <Text allowFontScaling={false} style={[st.emptySub, { color: theme.muted }]}>{t('savedSub')}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/feed')}
            style={({ pressed }) => [st.cta, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
          >
            <Text allowFontScaling={false} style={st.ctaText}>{t('backFeed')}</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <>
        {shownOffers.length > 0 && (
          <View style={st.section}>
            {/* `.saved-section-title`: the store mark in brand, 16px, 8 to the words. */}
            <View style={st.sectionHead}>
              <Icon name="store" size={16} color={theme.brand} />
              <Text allowFontScaling={false} style={[st.sectionTitle, { color: theme.ink }]}>{t('savedListings')}</Text>
            </View>
            <View style={st.grid}>
              {shownOffers.map(offerCard)}
              {(offerFilling || (offerPending && moreOffers)) && [0, 1, 2].map(skCard)}
            </View>
            {offers.failed && shownOffers.length > 0 && (
              <Pressable accessibilityRole="button" onPress={() => void pull('offers', offers.cursor)} style={st.moreRow}>
                <Text allowFontScaling={false} style={[st.moreText, { color: theme.brand }]}>{t('retry')}</Text>
              </Pressable>
            )}
          </View>
        )}

        {shownPosts.length > 0 && (
          <View style={st.postList}>
            {shownPosts.map(post => (
              <PostCard
                key={post.id}
                post={post}
                onToast={showToast}
                onNeedSignIn={() => router.push('/')}
                onBlock={(authorId) => setKept(prev => ({ ...prev, rows: prev.rows.filter(p => p.authorId !== authorId) }))}
                onDeleted={(postId) => setKept(prev => ({ ...prev, rows: prev.rows.filter(p => p.id !== postId) }))}
              />
            ))}
            {(postFilling || (postPending && morePosts)) && (
              <ShimmerClock>
                <FeedSkeleton />
              </ShimmerClock>
            )}
            {kept.failed && shownPosts.length > 0 && (
              <Pressable accessibilityRole="button" onPress={() => void pull('posts', kept.cursor)} style={st.moreRow}>
                <Text allowFontScaling={false} style={[st.moreText, { color: theme.brand }]}>{t('retry')}</Text>
              </Pressable>
            )}
          </View>
        )}
      </>
    );
  };

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => openWeb('/notifications')}
        unread={0}
      />

      {/* The phone site hides this page's own title row; the app keeps it, because the
          reader came in through the drawer and needs the way back. */}
      <View style={[st.header, { borderBottomColor: theme.line }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => (router.canGoBack() ? router.back() : router.push('/feed'))}
          style={st.headerBack}
          hitSlop={8}
        >
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <View style={st.headerCopy}>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.headerTitle, { color: theme.ink }]}>{t('savedPosts')}</Text>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.headerSub, { color: theme.muted }]}>{t('savedSub')}</Text>
        </View>
        <View style={st.headerSpacer} />
      </View>

      <ScrollView
        style={st.fill}
        contentContainerStyle={[st.scroll, { paddingBottom: BOTTOM_BAR + insets.bottom + 24 }]}
        onScroll={onScroll}
        onContentSizeChange={() => step()}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="always"
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => reRead(true)}
            tintColor={theme.muted}
            colors={[theme.brand]}
          />
        )}
      >
        {body()}
      </ScrollView>

      <BottomNav
        active=""
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/'); return; }
          openWeb(key);
        }}
        unreadMsg={0}
        feedNew={0}
      />
      <MenuSheet
        open={drawer}
        onClose={() => setDrawer(false)}
        onToast={showToast}
        onSignedOut={() => { gen.current += 1; setOffers(offersOf()); setKept(postsOf()); }}
      />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  scroll: { flexGrow: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  headerBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  headerSub: { fontSize: 12.5, marginTop: 1 },
  headerSpacer: { width: 36 },

  // .saved-section: 4px over the block, 8 under, the title 12 in from the edge.
  section: { paddingTop: 4, paddingBottom: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingHorizontal: 16 },
  sectionTitle: { fontSize: 15, fontWeight: '800' },

  // .market-grid at phone width: 10 between the cards, 12 to the sides.
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingHorizontal: SIDE, paddingTop: 14 },
  card: { width: CARD_W, borderWidth: 1, borderRadius: 14, overflow: 'hidden', marginBottom: GAP },
  media: { aspectRatio: 4 / 3 },
  noImg: { alignItems: 'center', justifyContent: 'center', opacity: 0.5 },
  body: { gap: 4, paddingVertical: 8, paddingHorizontal: 10, paddingBottom: 10 },
  price: { fontSize: 14.5, fontWeight: '800' },
  title: { fontSize: 13, lineHeight: 18 },
  loc: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  locText: { fontSize: 12, flexShrink: 1 },
  sold: {
    position: 'absolute',
    top: 8,
    left: 8,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 9999,
    backgroundColor: 'rgba(16,17,20,.82)',
  },
  soldText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.4 },
  promoted: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 9999,
  },
  promotedText: { fontSize: 11, fontWeight: '800' },

  // .saved-list
  postList: { paddingBottom: 24 },

  notice: { paddingVertical: 32, paddingHorizontal: 20, gap: 12 },
  noticeText: { fontSize: 14 },
  noticeLink: { fontSize: 14, fontWeight: '600' },

  // .empty-state: 64 of air, a 76 disc, then the brand pill.
  empty: { alignItems: 'center', gap: 14, paddingVertical: 64, paddingHorizontal: 24 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', maxWidth: 340, lineHeight: 22, textAlign: 'center' },
  emptySub: { fontSize: 14, textAlign: 'center', maxWidth: 340, lineHeight: 20 },
  cta: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 9999,
    shadowColor: 'rgba(182,55,64,0.35)',
    shadowOpacity: 1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
  },
  ctaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },

  moreRow: { alignItems: 'center', paddingVertical: 10 },
  moreText: { fontSize: 13.5, fontWeight: '700' },
});
