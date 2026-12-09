import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing, FlatList, Linking, NativeScrollEvent, NativeSyntheticEvent, Platform,
  Pressable, StyleSheet, Text, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Defs, LinearGradient, RadialGradient, Rect, Stop, Svg } from 'react-native-svg';
import { BottomNav, Toast } from '../components/Chrome';
import { ShimmerClock, SkeletonBar } from '../components/FeedSkeleton';
import Avatar from '../components/Avatar';
import CommentSheet from '../components/CommentSheet';
import Icon from '../components/Icon';
import ReactionBar from '../components/ReactionBar';
import ReelPlayer from '../components/ReelPlayer';
import ReportSheet from '../components/ReportSheet';
import VerifiedBadge from '../components/VerifiedBadge';
import { useApp } from '../lib/AppContext';
import { API_BASE, ApiError, api, type Page } from '../lib/api';
import { compact, mapPost, type MediaCell, type Post, type ReactionKind } from '../lib/feed';
import type { TranslationKey } from '../lib/i18n';
import {
  askGraph, cellFor, flipSave, isSaved, readSaves, setGraph, tapFollow, tapUnfollow, useGraph,
} from '../lib/graph';
import { useShare } from '../lib/ShareHost';
import { bumpNew, clearNew } from '../lib/newCount';
import PagerView from 'react-native-pager-view';

/**
 * The reels shelf, ported from components/ReelsFeed.tsx at the sizes the phone
 * cascade in globals.css settles on: a black page the height of the screen less the
 * bar, one clip per screen, the header floating over it, the thumb rail down the right
 * edge and the caption over the foot of the picture.
 *
 * The shelf reads the feed's own door with `media=video` rather than a bare post list
 * because that is where a paid placement is settled — which campaign this reader is
 * owed and what the payer is charged for showing it.
 */

const RATES = [0.5, 1, 1.5, 2];

interface Slide {
  key: string;
  post: Post;
  media: MediaCell;
  mediaIndex: number;
}

/** The card at the end of a guest's shelf is a page of its own, and swipeable to. */
const END_PAGE = { key: 'end' } as const;
type PageRow = Slide | typeof END_PAGE;
const isEnd = (row: PageRow): row is typeof END_PAGE => row.key === 'end';

/** `.reel-meta`'s text-shadow, which every line inside it inherits. */
const INK_SHADOW = {
  textShadowColor: 'rgba(0,0,0,.75)',
  textShadowRadius: 10,
  textShadowOffset: { width: 0, height: 1 },
};

/** `.reel-promo`'s own, harder shadow: the paid line sits over the brightest picture. */
const PROMO_SHADOW = {
  textShadowColor: 'rgba(0,0,0,.9)',
  textShadowRadius: 8,
  textShadowOffset: { width: 0, height: 1 },
};

/**
 * `.reels-page`: near-black with a cold wash in each corner. The site paints these as
 * two CSS radial gradients; the same two ellipses are drawn here because React Native
 * has no radial background of its own.
 */
function Wash() {
  return (
    <Svg style={StyleSheet.absoluteFill} accessible={false}>
      <Defs>
        <RadialGradient id="reel-rose" cx="12%" cy="0%" r="90%" gradientTransform="translate(0,0) scale(1, 0.667)">
          <Stop offset="0%" stopColor="#B63740" stopOpacity={0.22} />
          <Stop offset="60%" stopColor="#B63740" stopOpacity={0} />
          <Stop offset="100%" stopColor="#B63740" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="reel-blue" cx="92%" cy="100%" r="80%" gradientTransform="translate(0.92,1) scale(1, 0.75) translate(-0.92,-1)">
          <Stop offset="0%" stopColor="#1D6FD6" stopOpacity={0.16} />
          <Stop offset="62%" stopColor="#1D6FD6" stopOpacity={0} />
          <Stop offset="100%" stopColor="#1D6FD6" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="#07080A" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#reel-blue)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#reel-rose)" />
    </Svg>
  );
}

/** `.reel-top`'s scrim: the page is played through a band that fades down out of the bar. */
function Scrim() {
  return (
    <Svg style={StyleSheet.absoluteFill} accessible={false}>
      <Defs>
        <LinearGradient id="reel-scrim" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor="#000000" stopOpacity={0.62} />
          <Stop offset="100%" stopColor="#000000" stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#reel-scrim)" />
    </Svg>
  );
}

/**
 * `.reel-loading`: a reel that has not decoded its first frame is not an empty black
 * screen. The three shapes stand in for the frame and the ring says the wait is on purpose.
 */
function ReelLoading() {
  const pulse = useRef([0, 1, 2].map(() => new Animated.Value(0.45))).current;
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loops = pulse.map((v, i) => Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, delay: i * 160, duration: 575, easing: Easing.ease, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.45, duration: 575, easing: Easing.ease, useNativeDriver: true }),
    ])));
    const turn = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 800, easing: Easing.linear, useNativeDriver: true }),
    );
    loops.forEach(l => l.start());
    turn.start();
    return () => { loops.forEach(l => l.stop()); turn.stop(); };
  }, [pulse, spin]);

  return (
    <View pointerEvents="none" style={st.loading} accessibilityLabel="Loading this reel">
      {pulse.map((v, i) => (
        <Animated.View key={i} style={[st.loadingShape, { opacity: v }]}>
          <Svg style={StyleSheet.absoluteFill} accessible={false}>
            <Defs>
              <LinearGradient id={`sk${i}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.11} />
                <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0.03} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" rx={14} ry={14} fill={`url(#sk${i})`} />
          </Svg>
        </Animated.View>
      ))}
      <Animated.View
        style={[
          st.ring,
          { transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] },
        ]}
      />
    </View>
  );
}

/** `.reel-rail-item`: the disc and the count that hangs in the band under it. */
function RailItem({
  icon, filled, label, on, onPress, onLong,
}: {
  icon: 'comment' | 'bookmark' | 'bookmarkFill' | 'share';
  filled?: boolean;
  label: string;
  /** `.on` paints the disc rose; `.on.save` paints it amber. */
  on?: boolean;
  onPress: () => void;
  onLong?: () => void;
}) {
  const ink = on ? (filled ? '#F4B63F' : '#FF5D6C') : '#FFFFFF';
  const border = on ? (filled ? 'rgba(244,182,63,.55)' : 'rgba(255,93,108,.55)') : 'rgba(255,255,255,.16)';
  return (
    <View style={st.railItem}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onLongPress={onLong}
        delayLongPress={400}
        style={({ pressed }) => [
          st.disc,
          { borderColor: border },
          pressed ? { transform: [{ scale: 0.92 }] } : null,
        ]}
      >
        <Icon name={icon} size={21} color={ink} />
      </Pressable>
      <Text allowFontScaling={false} style={[st.railLabel, INK_SHADOW, { color: '#FFFFFF' }]}>
        {label}
      </Text>
    </View>
  );
}

/** The long-press menu: speed first because it is the one thing a viewer changes twice. */
function ReelMenu({
  bottom, rate, onRate, onShare, onReport, onBlock, name, t,
}: {
  /** `.reel-menu`'s `calc(88px + env(safe-area-inset-bottom))`. */
  bottom: number;
  rate: number;
  onRate: (r: number) => void;
  onShare: () => void;
  onReport: () => void;
  onBlock: () => void;
  name: string;
  t: (key: TranslationKey) => string;
}) {
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(rise, { toValue: 1, duration: 160, easing: Easing.ease, useNativeDriver: true }).start();
  }, [rise]);
  return (
    <Animated.View style={[st.menu, { bottom }, { opacity: rise, transform: [{ scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] }) }] }]}>
      <Pressable accessibilityRole="button" onPress={onShare} style={st.menuItem}>
        <Text allowFontScaling={false} style={st.menuText}>{t('share')}</Text>
      </Pressable>
      <View style={st.menuRow}>
        <Text allowFontScaling={false} style={st.menuLabel}>{t('playbackSpeed')}</Text>
        <View style={st.rates}>
          {RATES.map(r => (
            <Pressable
              key={r}
              accessibilityRole="button"
              accessibilityState={{ selected: rate === r }}
              onPress={() => onRate(r)}
              style={[st.rate, rate === r ? st.rateOn : null]}
            >
              <Text allowFontScaling={false} style={[st.rateText, rate === r ? { color: '#101114' } : null]}>
                {`${r}x`}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Pressable accessibilityRole="button" onPress={onReport} style={st.menuItem}>
        <Text allowFontScaling={false} style={st.menuText}>{t('report')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onBlock} style={st.menuItem}>
        <Text allowFontScaling={false} style={[st.menuText, st.danger]}>{`${t('block')} ${name}`}</Text>
      </Pressable>
    </Animated.View>
  );
}

/**
 * One slide of the shelf, memo'd on its own values. Everything the row reads arrives as
 * a plain value or a callback that never changes identity, so a page turn, a like, a
 * comment tally or the menu rebuilds only the slide it touches — the players on the
 * neighbours are left alone. A row redraws when its slide changes page, warms or cools,
 * opens its menu, is framed, is reacted to, is saved or is followed; nothing else.
 */
const SlideRow = React.memo(function SlideRow({
  item, height, active, warm, rate, menuOpen, commentsOn, open, framed,
  cellKind, cellN, commentCount, shareCount, saved, following, blocked, own, signedIn,
  bottomInset, brand, ink, surface, t, toast, needSignIn, onMenu, onComments, onRate,
  onExpand, onFramed, onReport, react, follow, ask, blockAuthor, openAuthor, shareSlide,
}: {
  item: Slide;
  height: number;
  active: boolean;
  warm: boolean;
  rate: number;
  menuOpen: boolean;
  commentsOn: boolean;
  open: boolean;
  framed: boolean;
  cellKind?: ReactionKind;
  cellN: number;
  commentCount: number;
  shareCount: number;
  saved: boolean;
  following: boolean;
  blocked: boolean;
  own: boolean;
  signedIn: boolean;
  bottomInset: number;
  brand: string;
  ink: string;
  surface: string;
  t: (key: TranslationKey) => string;
  toast: (message: string) => void;
  needSignIn: () => void;
  onMenu: (key: string | null) => void;
  onComments: (open: boolean) => void;
  onRate: (rate: number) => void;
  onExpand: (key: string, next: boolean) => void;
  onFramed: (key: string) => void;
  onReport: (postId: number) => void;
  react: (post: Post, kind: ReactionKind) => void;
  follow: (post: Post) => void;
  ask: (post: Post) => void;
  blockAuthor: (post: Post) => void;
  openAuthor: (post: Post) => void;
  shareSlide: (slide: Slide) => void;
}) {
  const post = item.post;
  const paid = (!!post.promo || post.promoted) && !own;
  return (
    <View style={[st.slide, { height }]}>
      <ReelPlayer
        src={item.media.src}
        duration={item.media.duration}
        active={active}
        // One step of head start on each side of the screen: the clip under the
        // thumb starts the moment the swipe lands, and nothing further away holds
        // bytes, a decoder or a surface. That was the shelf dying on the third or
        // fourth swipe.
        warm={warm}
        rate={rate}
        onSurfaceTap={() => onMenu(null)}
        onLongPress={() => onMenu(menuOpen ? null : item.key)}
        onBuffering={waiting => {
          // The skeleton stands in for a clip that has not decoded yet, so it is
          // lifted the first time the picture is there and never put back: a player
          // that blinks while it tops up its buffer would read as a stall between
          // two reels rather than as the clip it is showing.
          if (!waiting) onFramed(item.key);
        }}
      />
      {!framed && <ReelLoading />}

      {menuOpen && (
        <ReelMenu
          bottom={88 + bottomInset}
          rate={rate}
          onRate={onRate}
          onShare={() => { onMenu(null); void shareSlide(item); }}
          onReport={() => { onMenu(null); onReport(post.id); }}
          onBlock={() => { onMenu(null); void blockAuthor(post); }}
          name={post.name || post.username}
          t={t}
        />
      )}

      <View style={[st.rail, { bottom: 20 + bottomInset }]}>
        <View style={st.avatarBox}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={post.name || post.username}
            onPress={() => { onMenu(null); openAuthor(post); }}
            style={st.avatarRing}
          >
            <Avatar
              person={{ id: post.authorId, name: post.name, username: post.username, avatar: post.avatar }}
              size={46}
            />
          </Pressable>
          {!own && !blocked && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${following ? 'Unfollow' : 'Follow'} ${post.name || post.username}`}
              accessibilityState={{ selected: following }}
              onPress={() => { onMenu(null); follow(post); }}
              style={[st.follow, following ? st.followOn : null, { backgroundColor: following ? '#2C3440' : brand }]}
            >
              <Icon name={following ? 'check' : 'plus'} size={12} color="#FFFFFF" />
            </Pressable>
          )}
        </View>

        <ReactionBar
          rail
          kind={cellKind}
          count={cellN}
          emptyLabel={t('like')}
          signedIn={signedIn}
          onToast={toast}
          onReact={kind => { onMenu(null); react(post, kind); }}
          onNeedSignIn={needSignIn}
        />
        <RailItem
          icon="comment"
          label={commentCount > 0 ? compact(commentCount) : t('comment')}
          on={commentsOn}
          onPress={() => { onComments(true); onMenu(null); }}
        />
        <RailItem
          icon={saved ? 'bookmarkFill' : 'bookmark'}
          filled={saved}
          label={saved ? compact(1) : t('saveShort')}
          on={saved}
          onPress={() => {
            if (!signedIn) { needSignIn(); return; }
            toast(isSaved(post.id) ? t('unsave') : t('saved'));
            void flipSave(post.id, toast);
            onMenu(null);
          }}
        />
        <RailItem
          icon="share"
          label={shareCount > 0 ? compact(shareCount) : t('share')}
          onPress={() => { onMenu(null); void shareSlide(item); }}
        />
      </View>

      {/* The site's own bottom adds the safe area, but the frame already ends at the
          navbar's top line, so the caption would float a whole inset band above it. */}
      <View style={[st.meta, { bottom: 14 }]}>
        {paid && (
          <View style={st.promo}>
            <View style={st.promoChip}>
              <Icon name="chart" size={13} color="#FFD479" />
              <Text allowFontScaling={false} style={[st.promoChipText, PROMO_SHADOW]}>
                {t('promoted')}
              </Text>
            </View>
            <Text allowFontScaling={false} style={[st.promoTag, PROMO_SHADOW]}>{t('promoTagline')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => ask(post)}
              style={({ pressed }) => [st.promoCta, { backgroundColor: surface }, pressed ? { opacity: 0.85 } : null]}
            >
              <Icon name="msg" size={15} color={ink} />
              <Text allowFontScaling={false} style={[st.promoCtaText, { color: ink }]}>{t('messageNow')}</Text>
            </Pressable>
          </View>
        )}
        <Pressable
          accessibilityRole="link"
          onPress={() => { onMenu(null); openAuthor(post); }}
          style={st.author}
          hitSlop={4}
        >
          <Text allowFontScaling={false} numberOfLines={1} style={[st.authorText, INK_SHADOW]}>
            {post.name || post.username}
          </Text>
          {post.verified && <VerifiedBadge size={14} />}
        </Pressable>
        {!!post.text && (
          <Text
            allowFontScaling={false}
            numberOfLines={open ? undefined : 2}
            style={[st.caption, INK_SHADOW]}
          >
            {post.text}
          </Text>
        )}
        {!!post.text && post.text.length > 90 && (
          <Pressable
            accessibilityRole="button"
            onPress={() => onExpand(item.key, !open)}
            hitSlop={6}
            style={st.more}
          >
            <Text allowFontScaling={false} style={st.moreText}>{open ? 'less' : 'more'}</Text>
          </Pressable>
        )}
        {(!!post.mood || !!post.place) && (
          <View style={st.tags}>
            {post.mood && <Text allowFontScaling={false} style={st.tag}>{post.mood}</Text>}
            {post.place && <Text allowFontScaling={false} style={st.tag}>{post.place}</Text>}
          </View>
        )}
      </View>
    </View>
  );
});

export default function ReelsScreen() {
  const { me, theme, t, featureLock } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ reel?: string }>();
  const insets = useSafeAreaInsets();
  const share = useShare();
  useGraph();

  const videoOff = featureLock('video');
  const [rows, setRows] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [filling, setFilling] = useState(true);
  const [error, setError] = useState('');
  const [height, setHeight] = useState(0);
  const [index, setIndex] = useState(0);
  const [rate, setRate] = useState(1);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [comments, setComments] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [reporting, setReporting] = useState<number | null>(null);
  const [likes, setLikes] = useState<Record<number, { kind?: ReactionKind; n: number }>>({});
  const [commentDelta, setCommentDelta] = useState<Record<number, number>>({});
  const [shares, setShares] = useState<Record<number, number>>({});
  const [toast, setToast] = useState('');

  // Android carries the shelf on the phone's own pager (ViewPager2's snap helper: one
  // swipe buys exactly one reel, the translation drawn on the UI thread); iOS keeps the
  // list pager, whose paging already reads right.
  const pagerAndroid = useRef<React.ComponentRef<typeof PagerView>>(null);
  const pagerIOS = useRef<FlatList<PageRow>>(null);
  const indexRef = useRef(0);
  const viewedKey = useRef<string | null>(null);
  /**
   * Set by a tap on the Reels tab the reader is already standing on. A re-read normally
   * keeps their place in the shelf; this says the place they asked for is the head of it.
   */
  const toTop = useRef(false);
  // The feed hands a lone clip over as `?reel=<postId>-<mediaIndex>`, the same key the
  // site's shelf opens on. Held in a ref, not state: it is spent once, on the page that
  // carries it, and a later pull must not snap the reader back to it.
  const want = useRef<string>(typeof params.reel === 'string' ? params.reel : '');
  const countedKey = useRef<string | null>(null);
  const signatureRef = useRef('');
  /** The keys the shelf held before its last change, so a page laid under the reader is told apart from a re-read that moved them. */
  const keysRef = useRef<string[]>([]);
  const gen = useRef(0);
  const busy = useRef(false);
  const pulledAt = useRef(0);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const doneRef = useRef(done);
  doneRef.current = done;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);
  const slides = useMemo<Slide[]>(() => rows
    .filter(post => post.status === 'live')
    .flatMap(post => post.media
      .map((media, mediaIndex) => ({ media, mediaIndex }))
      .filter(({ media }) => media.kind === 'video' && !!media.src)
      .map(({ media, mediaIndex }) => ({ key: `${post.id}-${mediaIndex}`, post, media, mediaIndex }))),
  [rows]);

  const signature = slides.map(s => s.key).join('|');

  /**
   * Page one. A reload is what arriving is: the shelf is re-read newest first, so a
   * reel posted while the reader was elsewhere takes the top of it.
   */
  const pull = useCallback(async () => {
    const mine = ++gen.current;
    pulledAt.current = Date.now();
    busy.current = true;
    try {
      const page = await api.get<Page<Record<string, unknown>>>('/api/feed/', { media: 'video' });
      if (mine !== gen.current) return;
      const fresh = (page.results || [])
        .filter(row => row.status !== 'hidden' && row.status !== 'removed')
        .map(mapPost);
      const before = rowsRef.current;
      setRows(fresh);
      setCursor(page.next_cursor || null);
      setDone(page.has_more === false);
      setError('');
      setLoaded(true);
      // A shelf the reader is halfway down keeps its place through a re-read, so the
      // clips above them are ones they have not met. At the head there is nothing to
      // save up: what landed is what they are watching.
      if (before.length && indexRef.current > 0) {
        const seen = new Set(before.map(p => p.id));
        bumpNew('reels', fresh.reduce((n, p) => (seen.has(p.id) ? n : n + 1), 0));
      } else {
        clearNew('reels');
      }
    } catch (err) {
      if (mine !== gen.current) return;
      setError(err instanceof ApiError ? err.detail : t('listFailed'));
      setLoaded(true);
    } finally {
      if (mine === gen.current) setFilling(false);
      busy.current = false;
    }
  }, [t]);

  /** The next keyset page, laid under the clips the reader has not reached yet. */
  const more = useCallback(async () => {
    if (busy.current || doneRef.current || !cursorRef.current) return;
    const mine = gen.current;
    busy.current = true;
    try {
      const page = await api.get<Page<Record<string, unknown>>>(
        '/api/feed/', { media: 'video', cursor: cursorRef.current },
      );
      if (mine !== gen.current) return;
      const seen = new Set(rowsRef.current.map(p => p.id));
      const fresh = (page.results || [])
        .filter(row => row.status !== 'hidden' && row.status !== 'removed')
        .filter(row => !seen.has(Number(row.id)))
        .map(mapPost);
      setRows(prev => [...prev, ...fresh]);
      setCursor(page.next_cursor || null);
      setDone(page.has_more === false);
    } catch { /* a page that will not land leaves the shelf the reader is on */ } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (me) readSaves();
    void pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id]);

  // Every arrival at the shelf is a fresh reading, and every clip it holds gets its
  // author's follow edge asked once, so the badge on the rail says what the site's does.
  useFocusEffect(useCallback(() => {
    if (Date.now() - pulledAt.current < 1500) return;
    void pull();
  }, [pull]));

  /**
   * The shelf is deliberately silent about the app coming back to the foreground.
   * `lib/useAppWake.ts` is the phone's `visibilitychange`, and every other screen re-reads
   * on it, but a reel is still on the air while the app is away, and a re-read under it
   * moves the stack: the reader returns to another person's clip with the sound of the one
   * they left. Arrival at the shelf above still reads fresh, and so does the tab.
   */

  useEffect(() => {
    if (!me) return;
    for (const post of rows) askGraph(post.username);
  }, [me, rows]);

  /** Carry the shelf to a page without animation, on whichever pager the platform holds. */
  const goto = useCallback((target: number) => {
    if (Platform.OS === 'android') pagerAndroid.current?.setPage(target);
    else pagerIOS.current?.scrollToOffset({ offset: target * height, animated: false });
  }, [height]);

  /**
   * A tap on the tab the reader is already standing on: the shelf goes back to its head
   * and is re-read from there, the way the site's own pull answers.
   */
  const atHead = useCallback(() => {
    toTop.current = true;
    want.current = '';
    indexRef.current = 0;
    viewedKey.current = null;
    setIndex(0);
    goto(0);
    void pull();
  }, [goto, pull]);

  // A re-read can prepend clips. The reader keeps their place in the shelf rather
  // than being carried back to the top of a list they were halfway down.
  useEffect(() => {
    if (!height) return;
    if (signatureRef.current === signature) {
      // Nothing new arrived, so there is no reading to carry the ask into.
      toTop.current = false;
      return;
    }
    signatureRef.current = signature;
    const before = keysRef.current;
    const keys = slides.map(s => s.key);
    keysRef.current = keys;
    const appended = before.length > 0
      && keys.length >= before.length
      && before.every((key, i) => keys[i] === key);

    // A clip named on the way in is the page to open on. If the first page does not
    // hold it, the shelf keeps reading until it does or the pages run out.
    let named = -1;
    if (want.current) {
      const at = slides.findIndex(s => s.key === want.current);
      if (at >= 0) {
        named = at;
        want.current = '';
      } else if (doneRef.current) {
        want.current = '';
      } else {
        void more();
      }
    }

    // A page laid under the reader moves nothing: the clip under their thumb is still
    // the clip under their thumb. Re-anchoring here would also take the swipe they are
    // in the middle of back to where it started, which is the stall before the next
    // reel rather than the next reel.
    if (appended && named < 0) return;

    let target = named >= 0 ? named : (viewedKey.current ? slides.findIndex(s => s.key === viewedKey.current) : -1);
    // A tap on the tab outranks the place the reader had reached: the head of the new
    // reading is the place they asked for.
    if (toTop.current) {
      toTop.current = false;
      if (named < 0) target = -1;
    }
    target = Math.max(0, target);
    indexRef.current = target;
    viewedKey.current = slides[target]?.key ?? null;
    setIndex(target);
    goto(target);
  }, [signature, goto, height, slides, more]);

  /** The page the pager landed on is the reel being watched. */
  const onPageSelected = useCallback((e: { nativeEvent: { position: number } }) => {
    const i = e.nativeEvent.position;
    if (i === indexRef.current) return;
    indexRef.current = i;
    viewedKey.current = slides[i]?.key ?? null;
    setIndex(i);
    setComments(false);
    setMenuFor(null);
    // The head of the shelf is the newest clip, so the tally is spent the moment it
    // is on screen.
    if (i === 0) clearNew('reels');
    // Two slides of runway: the next page is already in flight before the reader
    // reaches the end of the one on screen.
    if (slides.length - i <= 2) void more();
  }, [slides, more]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!height || !slides.length) return;
    const off = e.nativeEvent.contentOffset.y;
    const i = Math.max(0, Math.min(Math.round(off / height), slides.length - 1));
    if (i !== indexRef.current) {
      indexRef.current = i;
      viewedKey.current = slides[i]?.key ?? null;
      setIndex(i);
      setComments(false);
      setMenuFor(null);
      // The head of the shelf is the newest clip, so the tally is spent the moment it
      // is on screen.
      if (i === 0) clearNew('reels');
    }
    // Two slides of runway: the next page is already in flight before the reader
    // reaches the end of the one on screen.
    if (slides.length - i <= 2) void more();
  };

  /** The card at the end of a guest's shelf is a page of its own, and swipeable to. */
  const endCard = !me && loaded && done && !!slides.length;
  const pages = useMemo<PageRow[]>(() => (endCard ? [...slides, END_PAGE] : slides), [slides, endCard]);

  /** The reel on screen is the reel being watched, so it is counted once. */
  useEffect(() => {
    const slide = slides[index];
    if (!slide || countedKey.current === slide.key) return;
    countedKey.current = slide.key;
    void api.post(`/api/posts/${slide.post.id}/view/`, {}).catch(() => { /* a reel still plays when its counter refuses */ });
  }, [index, slides]);

  /**
   * The rail's number is the post's own tally plus the clips under it, which is what
   * the site's `extraCount` adds. A tap only moves the post's reaction, so the clip
   * half rides along as a constant.
   */
  const cellOf = useCallback((post: Post): { kind?: ReactionKind; n: number } => {
    const held = likes[post.id];
    if (held) return held;
    return { kind: post.myReaction, n: post.likeCount + post.media.reduce((n, m) => n + (m.likeCount || 0), 0) };
  }, [likes]);

  const applyReact = useCallback((post: Post, kind: ReactionKind) => {
    if (!me) { router.push('/'); return; }
    const now = cellOf(post);
    const off = now.kind === kind;
    const nextKind = off ? undefined : kind;
    const next = { kind: nextKind, n: Math.max(0, now.n + ((nextKind ? 1 : 0) - (now.kind ? 1 : 0))) };
    setLikes(prev => ({ ...prev, [post.id]: next }));
    const run = off
      ? api.del('/api/reactions/toggle/', { target_type: 'post', target_id: String(post.id) })
      : api.post('/api/reactions/', { target_type: 'post', target_id: String(post.id), kind });
    run.catch(err => {
      setLikes(prev => {
        const back = { ...prev };
        if (prev[post.id]) back[post.id] = now; else delete back[post.id];
        return back;
      });
      showToast(err instanceof ApiError ? err.detail : 'Sign in to react.');
    });
  }, [cellOf, me, router, showToast]);

  /** The clip's own row names the campaign that bought it, so a tap is written down. */
  const track = useCallback((post: Post, kind: 'click' | 'profile') => {
    const promoId = post.promoId;
    if (!promoId || me?.id === post.authorId) return;
    void api.post(`/api/promotions/${promoId}/track/`, { event: kind }).catch(() => { /* the tap happened anyway */ });
  }, [me]);

  const recordShare = useCallback(async (post: Post, people?: number[]) => {
    if (!people) setShares(prev => ({ ...prev, [post.id]: (prev[post.id] ?? post.shareCount) + 1 }));
    try {
      const row = await api.post<{ share_count?: number }>(`/api/posts/${post.id}/share/`, people ? { with: people.map(String) } : {});
      if (typeof row?.share_count === 'number') setShares(prev => ({ ...prev, [post.id]: row.share_count as number }));
    } catch { /* the link left anyway; the next read settles the number */ }
  }, []);

  // A menu raised by a hold shares the sheet the rail does: a reel is sent to people
  // and apps, not only pasted as a link. The desk's ceiling is asked first.
  const shareReel = useCallback(async (slide: Slide) => {
    try {
      const gate = await api.get<{ allowed?: boolean; detail?: string }>(`/api/posts/${slide.post.id}/share/`);
      if (gate?.allowed === false) { showToast(gate.detail || 'Wait a moment and share again.'); return; }
    } catch { /* a desk that will not answer is no reason to stop a person sharing */ }
    share.open({
      url: `${API_BASE}/video/${slide.post.id}-${slide.mediaIndex}`,
      title: `${slide.post.name || slide.post.username} on Exposing`,
      text: (slide.post.text || '').slice(0, 140),
      preview: {
        title: slide.post.name || slide.post.username,
        subtitle: (slide.post.text || '').slice(0, 120),
        video: slide.media.src,
      },
      onShared: people => void recordShare(slide.post, people),
      onToast: showToast,
    });
  }, [recordShare, share, showToast]);

  const block = useCallback(async (post: Post) => {
    const before = cellFor(post.username);
    setGraph(post.username, { follow: before?.follow || 'none', blocked: true });
    try {
      await api.post('/api/blocks/', { username: post.username });
      setRows(prev => prev.filter(p => p.authorId !== post.authorId));
      setMenuFor(null);
      showToast('Blocked. Their posts are out of your feed.');
    } catch (err) {
      setGraph(post.username, before || { follow: 'none', blocked: false });
      showToast(err instanceof ApiError ? err.detail : 'Could not block.');
    }
  }, [showToast]);

  // The badge on a reel answers only for "following", exactly as the site's does:
  // an outstanding request still reads as a plus over the clip.
  const toggleFollowOf = useCallback((post: Post) => {
    if (!me) { router.push('/'); return; }
    if (cellFor(post.username)?.follow === 'following') void tapUnfollow(post.username, showToast);
    else void tapFollow(post.username, showToast);
  }, [me, router, showToast]);

  const askReel = useCallback((post: Post) => {
    track(post, 'click');
    const promoId = post.promoId;
    const seed = post.text.trim() ? t('promoAsk', { text: post.text.trim().slice(0, 80) }) : t('promoAskBare');
    if (!me) { router.push('/'); return; }
    router.push(`/messages/${post.username}?seed=${encodeURIComponent(seed)}${promoId ? `&promo=${promoId}` : ''}`);
  }, [me, router, t, track]);

  // The app carries the person's own page, so the name and the face go there and the
  // paid tap is written down on the way.
  const openProfile = useCallback((post: Post) => {
    track(post, 'profile');
    router.push(`/u/${post.username}`);
  }, [router, track]);

  // One identity for the shelf's life, so a row's props do not change when these do not.
  const needSignIn = useCallback(() => router.push('/'), [router]);
  const setExpandedOf = useCallback((key: string, next: boolean) => {
    setExpanded(prev => ({ ...prev, [key]: next }));
  }, []);
  const markFramed = useCallback((key: string) => {
    setReady(prev => (prev[key] === true ? prev : { ...prev, [key]: true }));
  }, []);

  const current = slides[index];

  // The shelf's rows are memo'd on their own values, so a like, a tally or a menu lands
  // on the one slide it belongs to. Rebuilding every mounted slide on each change —
  // players included — was the weight that grew with every clip the reader scrolled past.
  const renderItem = useCallback(({ item, index: i }: { item: PageRow; index: number }) => {
    if (isEnd(item)) {
      return (
        <View style={[st.slide, st.end, { height }]}>
          <Text style={st.endText}>{t('keepReading')}</Text>
          <Pressable accessibilityRole="link" onPress={() => router.push('/')} hitSlop={8}>
            <Text style={st.endLink}>{t('signIn')}</Text>
          </Pressable>
        </View>
      );
    }
    const post = item.post;
    const graph = cellFor(post.username);
    const held = likes[post.id];
    return (
      <SlideRow
        item={item}
        height={height}
        active={i === index}
        warm={Math.abs(i - index) <= 1}
        rate={rate}
        menuOpen={menuFor === item.key}
        commentsOn={comments && i === index}
        open={!!expanded[item.key]}
        framed={ready[item.key] === true}
        cellKind={held ? held.kind : post.myReaction}
        cellN={held ? held.n : post.likeCount + post.media.reduce((n, m) => n + (m.likeCount || 0), 0)}
        commentCount={Math.max(0, post.commentCount + (commentDelta[post.id] || 0))}
        shareCount={shares[post.id] ?? post.shareCount}
        saved={isSaved(post.id)}
        following={graph?.follow === 'following'}
        blocked={!!graph?.blocked}
        own={!!me && me.id === post.authorId}
        signedIn={!!me}
        bottomInset={insets.bottom}
        brand={theme.brand}
        ink={theme.ink}
        surface={theme.surface}
        t={t}
        toast={showToast}
        needSignIn={needSignIn}
        onMenu={setMenuFor}
        onComments={setComments}
        onRate={setRate}
        onExpand={setExpandedOf}
        onFramed={markFramed}
        onReport={setReporting}
        react={applyReact}
        follow={toggleFollowOf}
        ask={askReel}
        blockAuthor={block}
        openAuthor={openProfile}
        shareSlide={shareReel}
      />
    );
  }, [
    applyReact, askReel, block, commentDelta, comments, expanded, height, index, insets.bottom,
    likes, markFramed, menuFor, needSignIn, openProfile, rate, ready, router, setExpandedOf,
    shareReel, shares, showToast, t, theme.brand, theme.ink, theme.surface, toggleFollowOf,
  ]);

  const navH = 58 + insets.bottom;

  const body = () => {
    if (slides.length) {
      if (Platform.OS === 'android') {
        // The pager is the phone's own: ViewPager2 snaps one page per swipe with its
        // snap helper, and the translation between reels is drawn on the UI thread —
        // no JavaScript runs in the gesture, which is what a fling that used to carry
        // through two reels read as. Only the pages near the one on screen hold rows;
        // a page further out stands as plain black, the same cold slide a list window
        // used to show, so a long shelf cannot grow the app under the reader's thumb.
        return (
          <PagerView
            ref={pagerAndroid}
            style={st.scroll}
            initialPage={indexRef.current}
            offscreenPageLimit={1}
            overdrag={false}
            orientation="vertical"
            onPageSelected={onPageSelected}
          >
            {pages.map((row, i) => (
              <View key={row.key} collapsable={false}>
                {Math.abs(i - index) <= 2 || isEnd(row)
                  ? renderItem({ item: row, index: i })
                  : <View style={[st.slide, { height, backgroundColor: '#000000' }]} />}
              </View>
            ))}
          </PagerView>
        );
      }
      return (
        <FlatList
          ref={pagerIOS}
          data={pages}
          keyExtractor={item => item.key}
          renderItem={renderItem}
          getItemLayout={(_data, i) => ({ length: height, offset: height * i, index: i })}
          style={st.scroll}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          bounces={false}
          decelerationRate="fast"
          scrollEventThrottle={16}
          onScroll={onScroll}
          // Three windows keep three slides mounted, and each slide is a fullscreen
          // player: five mounted players of 1080p buffers was the memory that ended
          // the process mid-shelf. The warm prop below is the second half of the same
          // ask — a mounted slide further than one step holds nothing.
          initialNumToRender={1}
          maxToRenderPerBatch={1}
          windowSize={3}
          removeClippedSubviews={false}
        />
      );
    }
    if (!loaded && !error) {
      return (
        <ShimmerClock>
          <View style={[st.skeleton, { backgroundColor: theme.paper, borderColor: theme.line }]}>
            <View style={st.skeletonHead}>
              <SkeletonBar width={44} height={44} round={22} />
              <View style={st.skeletonLines}>
                <SkeletonBar width="62%" height={11} />
                <SkeletonBar width="40%" height={9} />
              </View>
            </View>
            <SkeletonBar width="100%" height={180} round={12} />
          </View>
        </ShimmerClock>
      );
    }
    return (
      <View style={st.emptyBox}>
        <Text style={st.empty}>
          {error ? `${error} ` : videoOff ? videoOff.msg : t('noReels')}
        </Text>
        {!!error && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void pull()}
            style={({ pressed }) => [
              st.ghost,
              { borderColor: theme.line, backgroundColor: theme.paper },
              pressed ? { opacity: 0.85 } : null,
            ]}
          >
            <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{'Try again'}</Text>
          </Pressable>
        )}
      </View>
    );
  };

  return (
    <View style={st.page}>
      <StatusBar style="light" />
      <Wash />
      <View
        style={st.frame}
        onLayout={e => setHeight(e.nativeEvent.layout.height)}
      >
        {height > 0 && body()}

        {/* The bar belongs to the shelf, not to the clip: one header over the whole frame. */}
        <View style={[st.top, { paddingTop: 10 + insets.top }]} pointerEvents="box-none">
          <Scrim />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to home"
            onPress={() => router.push('/feed')}
            style={st.home}
          >
            <Icon name="home" size={24} color="#FFFFFF" />
          </Pressable>
          <Text allowFontScaling={false} style={st.title}>{t('reels')}</Text>
        </View>

        {!!videoOff && (
          <View style={[st.offNote, { top: 58 + insets.top }]}>
            <Text style={st.offText}>{videoOff.msg}</Text>
          </View>
        )}
      </View>

      <BottomNav
        active="/video"
        onDark
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { atHead(); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
          openWeb(key);
        }}
      />

      {comments && current && (
        <CommentSheet
          postId={current.post.id}
          total={current.post.commentCount}
          onCount={delta => setCommentDelta(prev => ({ ...prev, [current.post.id]: (prev[current.post.id] || 0) + delta }))}
          onClose={() => setComments(false)}
          onToast={showToast}
        />
      )}

      {reporting !== null && (
        <ReportSheet
          targetType="post"
          targetId={String(reporting)}
          onClose={() => setReporting(null)}
          onToast={showToast}
        />
      )}

      <Toast message={toast} floor={navH} onClose={() => setToast('')} />
    </View>
  );
}

const st = StyleSheet.create({
  // `.reels-page`: the page runs to the top of the bar, which paints itself dark.
  page: { flex: 1, backgroundColor: '#07080A' },
  // `.reels-frame`: black behind the bars a wide clip takes, and a 520px column on a
  // screen wide enough for the page's own wash to show at either side.
  frame: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', backgroundColor: '#000000', overflow: 'hidden' },
  scroll: { flex: 1 },
  // `.reel-slide`
  slide: { width: '100%', overflow: 'hidden' },

  // `.reel-top`
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 20,
  },
  home: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,.14)',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.34,
    textShadowColor: 'rgba(0,0,0,.6)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },

  // `.reel-rail`
  rail: {
    position: 'absolute',
    right: 10,
    zIndex: 5,
    alignItems: 'center',
    gap: 14,
  },
  // `.reel-rail-item`: the disc and the 15px band its count hangs in.
  railItem: { width: 42, height: 57, alignItems: 'center' },
  disc: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,12,16,.45)',
  },
  railLabel: {
    position: 'absolute',
    bottom: 0,
    left: -8,
    width: 58,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 11,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,.85)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },

  // `.reel-avatar` + `.reel-follow`
  avatarBox: { width: 46, height: 46, marginBottom: 6 },
  avatarRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  follow: {
    position: 'absolute',
    left: 13,
    bottom: -9,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followOn: { backgroundColor: '#2C3440' },

  // `.reel-meta`
  meta: { position: 'absolute', left: 12, right: 76, zIndex: 5 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  authorText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', flexShrink: 1 },
  caption: { color: '#FFFFFF', fontSize: 13, lineHeight: 19, marginTop: 6 },
  more: { marginTop: 4, alignSelf: 'flex-start' },
  moreText: { color: 'rgba(255,255,255,.85)', fontSize: 12, fontWeight: '700' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  tag: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,.16)',
    overflow: 'hidden',
  },

  // `.reel-promo`
  promo: { gap: 6, marginBottom: 8, alignItems: 'flex-start' },
  promoChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  promoChipText: {
    color: '#FFD479',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.22,
    textShadowColor: '#000000',
  },
  promoTag: {
    maxWidth: 300,
    color: 'rgba(255,255,255,.88)',
    fontSize: 12.5,
    lineHeight: 17.5,
    textShadowColor: '#000000',
  },
  promoCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    width: '100%',
    maxWidth: 260,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  promoCtaText: { fontSize: 13, fontWeight: '800' },

  // `.reel-loading`
  loading: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 3,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 6,
    paddingBottom: '14%',
    backgroundColor: '#08090B',
    overflow: 'hidden',
  },
  loadingShape: { width: '27%', height: '46%', borderRadius: 14, overflow: 'hidden' },
  ring: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 34,
    height: 34,
    marginLeft: -17,
    marginTop: -17,
    borderRadius: 17,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,.18)',
    borderTopColor: '#FFFFFF',
  },

  // `.reel-menu`
  menu: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9,
    gap: 2,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.14)',
    backgroundColor: 'rgba(14,16,20,.92)',
    shadowColor: '#000000',
    shadowOpacity: 0.5,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 14 },
    elevation: 10,
  },
  menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingTop: 4, paddingHorizontal: 6, paddingBottom: 8 },
  menuLabel: { color: 'rgba(255,255,255,.72)', fontSize: 12.5, fontWeight: '700' },
  rates: { flexDirection: 'row', gap: 4 },
  rate: {
    minWidth: 44,
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.16)',
    alignItems: 'center',
  },
  rateOn: { backgroundColor: '#FFFFFF', borderColor: '#FFFFFF' },
  rateText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  menuItem: { paddingVertical: 11, paddingHorizontal: 10, borderRadius: 10 },
  menuText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  danger: { color: '#FF6B6B' },

  // `.reel-slide.reel-end`
  end: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  endText: { color: '#FFFFFF', maxWidth: 210, lineHeight: 21, opacity: 0.85, textAlign: 'center' },
  endLink: { color: '#FFFFFF', fontWeight: '600', textDecorationLine: 'underline' },

  // `.reels-empty`
  emptyBox: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  empty: { color: 'rgba(255,255,255,.8)', fontSize: 14, textAlign: 'center' },
  ghost: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  ghostText: { fontSize: 13, fontWeight: '700' },

  // `.feed-skeleton.reel-skeleton`
  skeleton: { gap: 12, marginBottom: 14, borderWidth: 1, borderRadius: 16, padding: 16 },
  skeletonHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skeletonLines: { flex: 1, gap: 7 },

  // `.feature-off-note.reel-off-note`
  offNote: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 3,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.18)',
    backgroundColor: 'rgba(10,12,15,.72)',
  },
  offText: { color: '#F2F3F4', fontSize: 13, lineHeight: 19.5, textAlign: 'center' },
});
