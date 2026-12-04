import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../components/Chrome';
import { ShimmerClock, SkeletonBar } from '../components/FeedSkeleton';
import Icon from '../components/Icon';
import MenuSheet from '../components/MenuSheet';
import NotificationRow from '../components/NotificationRow';
import { useApp } from '../lib/AppContext';
import { API_BASE } from '../lib/api';
import {
  clearNotes, loadNotes, loadNotesMore, markAllRead, markRead, pullNotesBadge,
  toggleSound, useNotes, type Note,
} from '../lib/notifications';
import { syncPushSound } from '../lib/push';
import useAppWake from '../lib/useAppWake';

/**
 * The bell, as a page. The sections are the site's two screens laid over each other:
 * what is still unread first, then the rows this calendar day wrote, then everything
 * older, which is exactly how /notifications and the top-bar tray cut the same list.
 *
 * A row keeps its unread ink until the thing it rang about has actually been looked at.
 * Walking into this list is not the look: the tap hands the reader to the thread, the
 * post or the wallet, and it is that page arriving which stamps the row as read. The rows
 * that only the site carries, a warning among them, are stamped when the browser is
 * opened, because the browser is where their notice lives.
 */

/** Ten at a time, which is the cut the server pages by, so a step is one round trip. */
const WINDOW = 10;
/** The site's PAGED_WINDOW dwell: long enough for a page to show itself as a page. */
const DWELL = 260;

const dayStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export default function NotificationsScreen() {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const notes = useNotes();

  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [limit, setLimit] = useState(WINDOW);
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState('');

  const pulledAt = useRef(0);
  const viewport = useRef(0);
  const stepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (stepTimer.current) clearTimeout(stepTimer.current);
  }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  const read = useCallback(() => {
    void markAllRead().then((ok) => { if (!ok) showToast(t('markReadFailed')); });
  }, [showToast, t]);

  const reRead = useCallback((pulling: boolean) => {
    if (!me) return;
    if (!pulling && Date.now() - pulledAt.current < 1500) return;
    pulledAt.current = Date.now();
    setLimit(WINDOW);
    if (pulling) setRefreshing(true);
    void loadNotes(me.username, { refresh: true }).finally(() => setRefreshing(false));
  }, [me]);

  // Arrival, and every return to a page the reader walked away from.
  useFocusEffect(useCallback(() => {
    void pullNotesBadge();
    reRead(false);
    return () => { /* the list is the app's, not the page's: it outlives this screen */ };
  }, [reRead]));

  const wokeAt = useAppWake();
  useEffect(() => {
    if (!wokeAt) return;
    reRead(false);
  }, [wokeAt, reRead]);

  // A seat that was never read has nothing to open.
  useEffect(() => {
    if (!me) clearNotes();
  }, [me]);

  const step = useCallback(() => {
    if (pending) return;
    if (limit < notes.rows.length) {
      setPending(true);
      stepTimer.current = setTimeout(() => {
        setLimit(n => Math.min(notes.rows.length, n + WINDOW));
        setPending(false);
      }, DWELL);
      return;
    }
    if (notes.hasMore && !notes.loading) void loadNotesMore();
  }, [limit, notes.hasMore, notes.loading, notes.rows.length, pending]);

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) step();
  }, [step]);

  /**
   * A list shorter than the screen cannot be scrolled to its seam, so it is stepped
   * by its own height instead. Grown past the viewport it is the thumb's business
   * again; without that test the page would walk every row the server has.
   */
  const onContentSize = useCallback((_w: number, height: number) => {
    if (height < viewport.current) step();
  }, [step]);

  /**
   * A tap only stamps the rows whose notice lives outside this app: the pageless one,
   * which the row itself is, and the site's own. Everything with a page here waits for
   * that page to arrive, so a bell the reader never reached stays inked in the list.
   */
  const open = useCallback((note: Note) => {
    const to = note.to;
    if (!to || 'web' in to) void markRead(note.id);
    if (!to) return;
    if ('web' in to) { openWeb(to.web); return; }
    if (to.app === 'thread') { router.push(`/messages/${to.handle}`); return; }
    if (to.app === 'room') { router.push(`/messages/g/${to.id}`); return; }
    if (to.app === 'post') { router.push(`/post/${to.id}`); return; }
    if (to.app === 'listing') { router.push(`/marketplace/${to.id}`); return; }
    if (to.app === 'profile') { router.push(`/u/${to.handle}`); return; }
    if (to.app === 'wallet') { router.push('/wallet'); return; }
    if (to.app === 'walletProof') { router.push(`/wallet/proof/${to.id}`); return; }
    if (to.app === 'walletPromotions') { router.push('/wallet/promotions'); return; }
    router.push('/messages');
  }, [openWeb, router]);

  /**
   * The chime is the phone's own and the server's too. A card is filed against one of
   * two channels because Android will not edit the sound of a channel already open, so
   * the switch has to re-write the answer this phone was filed under. Silent work when
   * no alert was ever asked for: there is no token to move.
   */
  const mute = useCallback(() => {
    toggleSound();
    void syncPushSound();
  }, []);

  const listed = tab === 'unread' ? notes.rows.filter(r => !r.read) : notes.rows;
  const shown = listed.slice(0, limit);
  const midnight = dayStart();
  const groups: { label: string; items: Note[] }[] = [];
  if (tab === 'all') {
    const waiting = shown.filter(r => !r.read);
    const sinceToday = shown.filter(r => r.read && r.ts >= midnight);
    const before = shown.filter(r => r.read && r.ts < midnight);
    if (waiting.length) groups.push({ label: t('unreadFilter'), items: waiting });
    if (sinceToday.length) groups.push({ label: t('today'), items: sinceToday });
    if (before.length) groups.push({ label: t('earlier'), items: before });
  } else if (shown.length) {
    groups.push({ label: '', items: shown });
  }
  const filling = !notes.loaded && !notes.error;
  const failed = !!notes.error && notes.rows.length === 0;
  const nothing = notes.loaded && notes.rows.length === 0 && !notes.error;

  const skRow = (key: number) => (
    <View key={key} style={st.row}>
      <SkeletonBar width={44} height={44} round={22} />
      <View style={st.skLines}>
        <SkeletonBar width="72%" height={12} />
        <SkeletonBar width="34%" height={10} />
      </View>
    </View>
  );

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => reRead(true)}
      />

      <View style={[st.head, { borderBottomColor: theme.line }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => (router.canGoBack() ? router.back() : router.push('/feed'))}
          style={st.back}
          hitSlop={8}
        >
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <View style={st.headCopy}>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.title, { color: theme.ink }]}>{t('notifications')}</Text>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.sub, { color: theme.muted }]}>
            {/* The site's own line under the title: a number while anything waits, the
                sentence that nothing does once it has all been read. */}
            {notes.unread > 0 ? `${notes.unread} ${t('unread')}` : t('allRead')}
          </Text>
        </View>
        {notes.unread > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('markAllRead')}
            onPress={read}
            style={[st.act, { backgroundColor: theme.tint }]}
          >
            <Icon name="check" size={19} color={theme.ink} />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="switch"
          accessibilityState={{ checked: notes.sound }}
          accessibilityLabel={notes.sound ? t('muteChime') : t('unmuteChime')}
          onPress={mute}
          style={[st.act, { backgroundColor: theme.tint }]}
        >
          <Icon name={notes.sound ? 'sound' : 'soundOff'} size={19} color={theme.ink} />
        </Pressable>
      </View>

      {!!me && (
        <View style={st.tabs} accessibilityRole="tablist">
          {(['all', 'unread'] as const).map(key => {
            const on = tab === key;
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => { setTab(key); setLimit(WINDOW); }}
                style={[st.tab, on ? { backgroundColor: theme.brandTint } : null]}
              >
                <Text allowFontScaling={false} style={[st.tabText, { color: on ? theme.brand : theme.muted }]}>
                  {key === 'all' ? t('allFilter') : `${t('unreadFilter')}${notes.unread > 0 ? ` (${notes.unread > 9 ? '9+' : notes.unread})` : ''}`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <ScrollView
        style={st.fill}
        contentContainerStyle={[st.scroll, { paddingBottom: BOTTOM_BAR + insets.bottom + 24 }]}
        onScroll={onScroll}
        onLayout={e => { viewport.current = e.nativeEvent.layout.height; }}
        onContentSizeChange={onContentSize}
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
        {!me ? (
          <View style={st.empty}>
            <View style={[st.emptyIcon, { backgroundColor: theme.brandTint }]}>
              <Icon name="bell" size={34} color={theme.brand} />
            </View>
            <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('needLogin')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/')}
              style={({ pressed }) => [st.cta, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
            >
              <Text allowFontScaling={false} style={st.ctaText}>{t('signIn')}</Text>
            </Pressable>
          </View>
        ) : filling ? (
          <ShimmerClock>
            <View style={st.list}>{[0, 1, 2].map(skRow)}</View>
          </ShimmerClock>
        ) : failed ? (
          <View style={st.empty}>
            <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('listFailed')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => reRead(true)}
              style={({ pressed }) => [st.cta, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
            >
              <Text allowFontScaling={false} style={st.ctaText}>{t('retry')}</Text>
            </Pressable>
          </View>
        ) : nothing ? (
          <View style={st.empty}>
            <View style={[st.emptyIcon, { backgroundColor: theme.brandTint }]}>
              <Icon name="bell" size={34} color={theme.brand} />
            </View>
            <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>{t('noNotifications')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/feed')}
              style={({ pressed }) => [st.cta, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
            >
              <Text allowFontScaling={false} style={st.ctaText}>{t('backFeed')}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={st.list}>
            {groups.map(group => (
              <View key={group.label || 'rows'}>
                {!!group.label && (
                  <Text allowFontScaling={false} style={[st.groupLabel, { color: theme.muted }]}>{group.label}</Text>
                )}
                {group.items.map(note => (
                  <NotificationRow key={note.id} note={note} onOpen={open} onToast={showToast} />
                ))}
              </View>
            ))}
            {shown.length === 0 && (
              <Text allowFontScaling={false} style={[st.allRead, { color: theme.muted }]}>{t('allRead')}</Text>
            )}
            {(pending || notes.loading) && notes.hasMore && (
              <ShimmerClock>
                <View style={st.list}>{[0, 1, 2].map(skRow)}</View>
              </ShimmerClock>
            )}
            {!!notes.error && notes.rows.length > 0 && (
              <Pressable accessibilityRole="button" onPress={() => void loadNotesMore()} style={st.moreRow}>
                <Text allowFontScaling={false} style={[st.moreText, { color: theme.brand }]}>{t('retry')}</Text>
              </Pressable>
            )}
          </View>
        )}
      </ScrollView>

      <BottomNav
        active=""
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
          openWeb(key);
        }}
      />
      <MenuSheet
        open={drawer}
        onClose={() => setDrawer(false)}
        onToast={showToast}
        onSignedOut={() => { setLimit(WINDOW); clearNotes(); }}
      />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  scroll: { flexGrow: 1 },

  // .home-header-row at phone width: 8 above, 12 to the sides, 4 under the copy.
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headCopy: { flex: 1 },
  title: { fontSize: 18, fontWeight: '800' },
  sub: { fontSize: 12.5, marginTop: 1 },
  act: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },

  // .panel-tabs: two equal pills, the open one dipped in the brand tint.
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 2 },
  tab: { flex: 1, paddingVertical: 7, borderRadius: 10, alignItems: 'center' },
  tabText: { fontSize: 13.5, fontWeight: '700' },

  // .notif-list, and the label that opens each group.
  list: { paddingTop: 4, paddingBottom: 28 },
  groupLabel: {
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 5,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 },
  skLines: { flex: 1, gap: 7 },
  allRead: { paddingHorizontal: 16, paddingTop: 18, fontSize: 14 },

  empty: { alignItems: 'center', gap: 14, paddingVertical: 64, paddingHorizontal: 24 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '700', maxWidth: 340, lineHeight: 22, textAlign: 'center' },
  cta: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 9999,
  },
  ctaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },

  moreRow: { alignItems: 'center', paddingVertical: 10 },
  moreText: { fontSize: 13.5, fontWeight: '700' },
});
