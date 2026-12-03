import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, PanResponder, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import { BOTTOM_BAR, BottomNav, Toast } from './Chrome';
import { useApp } from '../lib/AppContext';
import { ago } from '../lib/feed';
import { coinConfig, group, readWallet, useWallet, type Ask } from '../lib/wallet';

/**
 * One frame for every wallet screen, taken from `components/WalletShell.tsx`: the balance
 * always in sight, the sections one tap apart, and the desk's own coin terms quoted
 * off `/api/meta/` the moment they arrive. The page scrolls sideways as well as down: the
 * site's tab strip is a link per section, and on a phone the same walk is a thumb swipe.
 */

/**
 * The site's order at the site's labels, with the two payment doors traded for one: coins
 * are bought on the website, so the app keeps the reading half of the wallet and hands the
 * paying half over.
 */
export const WALLET_TABS = [
  { path: '/wallet', key: 'overview' },
  { path: '/wallet/history', key: 'history' },
  { path: '/wallet/requests', key: 'requests' },
  { path: '/wallet/pay', key: 'payCoins' },
  { path: '/wallet/promotions', key: 'promotions' },
] as const;

/** `StatusChip`, dot and all: the colour is the desk's stage, never a decoration. */
export function StatusChip({ status, label: own }: { status: string; label?: string }) {
  const { theme, t } = useApp();
  const label = own || (status === 'pending' || status === 'draft'
    ? t('pending')
    : status === 'approved' || status === 'active'
      ? t('approved')
      : status === 'rejected'
        ? t('rejected')
        : status === 'refunded'
          ? t('refunded')
          : status === 'refund_refused'
            ? t('refundRefused')
            : status === 'ended'
              ? t('ended')
              : status === 'paused'
                ? t('paused')
                : status);
  const green = status === 'approved' || status === 'active';
  const amber = status === 'pending' || status === 'draft' || status === 'paused';
  const red = status === 'rejected' || status === 'ended' || status === 'resubmitted'
    || status === 'refund_refused';
  const ink = green ? theme.green : amber ? theme.amberInk : red ? theme.red : theme.muted;
  // `--line-strong` is never declared, so the site paints that dot with its fallback.
  const dot = green ? theme.green : amber ? theme.amber
    : status === 'refunded' || status === 'ended' ? '#C9CCD1'
      : red ? theme.red : theme.muted;
  return (
    <View style={st.chip} accessibilityLabel={label}>
      <View style={[st.chipDot, { backgroundColor: dot }]} />
      <Text allowFontScaling={false} numberOfLines={1} style={[st.chipText, { color: ink }]}>
        {label.toUpperCase()}
      </Text>
    </View>
  );
}

/** `.wallet-sec`: the plate every block of the wallet sits on. */
export function Section({
  title, note, onNote, children,
}: {
  title: string;
  note?: string;
  onNote?: () => void;
  children: React.ReactNode;
}) {
  const { theme, t } = useApp();
  return (
    <View style={[st.sec, { borderColor: theme.line, backgroundColor: theme.paper }]}>
      <View style={st.secHead}>
        <Text allowFontScaling={false} style={[st.secTitle, { color: theme.ink }]}>{title}</Text>
        {!!note && (onNote ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={note}
            onPress={onNote}
            style={({ pressed }) => [pressed ? { opacity: 0.6 } : null]}
          >
            <Text allowFontScaling={false} style={[st.secNote, { color: theme.muted }]}>{note}</Text>
          </Pressable>
        ) : (
          <Text allowFontScaling={false} style={[st.secNote, { color: theme.muted }]}>{note}</Text>
        ))}
      </View>
      <View style={st.secBody}>{children}</View>
    </View>
  );
}

/** `.wallet-figures`: the big numbers over a hairline, in a row that wraps. */
export function Figures({ rows }: { rows: { value: string; label: string; tone?: 'in' | 'out' }[] }) {
  const { theme } = useApp();
  return (
    <View style={[st.figures, { borderBottomColor: theme.line }]}>
      {rows.map(row => (
        <View key={row.label} style={st.figure}>
          <Text
            allowFontScaling={false}
            style={[
              st.figureNum,
              { color: row.tone === 'in' ? theme.green : row.tone === 'out' ? theme.red : theme.ink },
            ]}
          >
            {row.value}
          </Text>
          <Text allowFontScaling={false} style={[st.figureLabel, { color: theme.muted }]}>
            {row.label.toUpperCase()}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * The hairline skeletons the wallet shows while a money list is on its way. `.wallet-skel`
 * breathes rather than sits still: `walletPulse` runs .55 to 1 and back over 1.1s, and a
 * list that looks finished while it is still unread reads as an empty wallet.
 */
export function Skels({ count = 2 }: { count?: number }) {
  const { theme } = useApp();
  const beat = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(beat, { toValue: 1, duration: 550, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(beat, { toValue: 0, duration: 550, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [beat]);

  return (
    <Animated.View
      style={[st.skels, { opacity: beat.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }]}
      accessibilityLabel="Loading"
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[st.skel, { backgroundColor: theme.tint }]} />
      ))}
    </Animated.View>
  );
}

export function Empty({ text }: { text: string }) {
  const { theme } = useApp();
  return <Text allowFontScaling={false} style={[st.empty, { color: theme.muted }]}>{text}</Text>;
}

/**
 * The wallet's own sentence, held where the shell can paint it over the viewport rather
 * than inside the scrolling page. A screen that hands the reader onward — the request form
 * sending to the list the new row just joined — passes the words as `flashed`, which is how
 * the rest of the app carries a toast across a navigation the site's global toast survives.
 */
export function useWalletToast() {
  const params = useLocalSearchParams();
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(''), 2600);
  }, []);
  const close = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setToast('');
  }, []);

  useEffect(() => {
    if (params.flashed) say(String(params.flashed));
  }, [params.flashed, say]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return { toast, say, close };
}

/**
 * The wallet's own frame. `active` is which of the six the screen is, and the pull
 * re-reads all three money lists the way the site's shell re-reads its lists. `onScroll`
 * is the seam the paged screens hang off: the body belongs to the shell, so a screen that
 * pages asks for the scroll rather than carrying its own.
 */
export default function WalletShell({
  active, toast, onToastClose, children, onScroll,
}: {
  active: string;
  toast?: string;
  onToastClose?: () => void;
  children: React.ReactNode;
  onScroll?: (event: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => void;
}) {
  const { me, booted, theme, t, featureLock } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  useWallet();
  const price = coinConfig().price;
  const walletOff = featureLock('wallet');
  const [refreshing, setRefreshing] = useState(false);
  const pulledAt = useRef(0);
  // The bar costs the page its own height, so the plates and the wallet's sentence both
  // have to be laid above it rather than under it.
  const navFloor = BOTTOM_BAR + insets.bottom;

  const read = useCallback((force: boolean) => {
    if (!me) return;
    const seat = String(me.id);
    if (!force && Date.now() - pulledAt.current < 1500) return;
    pulledAt.current = Date.now();
    readWallet(seat, force ? { force: true } : undefined);
  }, [me]);

  useFocusEffect(useCallback(() => {
    read(false);
  }, [read]));

  const go = useCallback((key: string) => {
    // The bottom bar's home key is `/`, but the feed lives at `/feed`; pushing `/`
    // lands on the login screen, which reads as a logout to the reader.
    if (key === '/') { router.push('/feed'); return; }
    if (key === '/video') { router.push('/video'); return; }
    if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
    if (key === '/me') { if (me?.username) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
    router.push(key as never);
  }, [me, router]);

  /**
   * The sections are neighbours in one strip, so a thumb that sweeps across the page means
   * the same thing it means on a tab: the next section or the previous one. The grab is
   * offered only to a movement that is clearly sideways, which leaves every vertical pull,
   * every row tap and the tab strip's own scroll to themselves.
   */
  const shift = (dir: number) => {
    const here = WALLET_TABS.findIndex(tab => tab.key === active);
    const next = WALLET_TABS[here + dir];
    if (next) router.push(next.path as never);
  };
  const shiftRef = useRef(shift);
  shiftRef.current = shift;
  const gesture = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 26 && Math.abs(g.dx) > Math.abs(g.dy) * 2.2,
    onPanResponderTerminationRequest: () => true,
    onPanResponderRelease: (_e, g) => {
      if (Math.abs(g.dx) < 64 || Math.abs(g.dx) < Math.abs(g.dy) * 2) return;
      shiftRef.current(g.dx < 0 ? 1 : -1);
    },
  })).current;

  const nav = (
    <>
      <BottomNav active="" onTab={go} />
      <Toast message={toast || ''} floor={navFloor} onClose={onToastClose || NoClose} />
    </>
  );

  if (!me) {
    return (
      <View style={[st.screen, { backgroundColor: theme.paper }]}>
        <View style={[st.top, { paddingTop: insets.top + 8, borderColor: theme.line }]}>
          <Text allowFontScaling={false} style={[st.h1, { color: theme.ink }]}>{t('wallet')}</Text>
        </View>
        {booted && (
          <View style={st.note}>
            <Text allowFontScaling={false} style={[st.noteText, { color: theme.muted }]}>{t('needLogin')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/')}
              style={({ pressed }) => [st.noteCta, { backgroundColor: theme.brand }, pressed ? { opacity: 0.85 } : null]}
            >
              <Text allowFontScaling={false} style={st.noteCtaText}>{t('signIn')}</Text>
            </Pressable>
          </View>
        )}
        {nav}
      </View>
    );
  }

  const balance = Math.round(Number(me.coins) || 0);

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <View style={[st.top, { paddingTop: insets.top + 6, borderColor: theme.line, backgroundColor: theme.paper }]}>
        <View style={st.topRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('back')}
            onPress={() => (router.canGoBack() ? router.back() : router.push('/feed'))}
            hitSlop={8}
            style={st.back}
          >
            <Icon name="back" size={22} color={theme.ink} />
          </Pressable>
          <View style={st.topCopy}>
            <Text allowFontScaling={false} style={[st.h1, { color: theme.ink }]}>{t('wallet')}</Text>
            <Text allowFontScaling={false} numberOfLines={2} style={[st.sub, { color: theme.muted }]}>
              {t('walletSub')}
            </Text>
          </View>
          <View style={st.balance}>
            <Text allowFontScaling={false} style={[st.balanceLabel, { color: theme.muted }]}>
              {t('balance').toUpperCase()}
            </Text>
            <Text allowFontScaling={false} style={[st.balanceNum, { color: theme.ink }]}>{balance}</Text>
            <Text allowFontScaling={false} style={[st.balanceNpr, { color: theme.muted }]}>
              {`≈ NPR ${group(balance * price)}`}
            </Text>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={st.tabs}
          contentContainerStyle={st.tabsRow}
        >
          {WALLET_TABS.map(tab => {
            const on = tab.key === active;
            return (
              <Pressable
                key={tab.path}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => router.push(tab.path as never)}
                style={st.tab}
              >
                <Text
                  allowFontScaling={false}
                  style={[st.tabText, { color: on ? theme.ink : theme.muted }, on ? st.tabOn : null]}
                >
                  {t(tab.key)}
                </Text>
                {on && <View style={[st.tabLine, { backgroundColor: theme.brand }]} />}
              </Pressable>
            );
          })}
        </ScrollView>
        {!!walletOff && (
          <View style={[st.off, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text allowFontScaling={false} style={[st.offText, { color: theme.muted }]}>{walletOff.msg}</Text>
          </View>
        )}
      </View>

      <View style={st.fill} {...gesture.panHandlers}>
        <ScrollView
          style={st.fill}
          contentContainerStyle={[st.body, { paddingBottom: navFloor + 24 }]}
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={80}
          refreshControl={(
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                read(true);
                setTimeout(() => setRefreshing(false), 450);
              }}
              tintColor={theme.muted}
              colors={[theme.brand]}
            />
          )}
        >
          {children}
        </ScrollView>
      </View>

      {nav}
    </View>
  );
}

const NoClose = () => undefined;

/** The row a purchase and a ledger entry share: date, words, figure. */
export function EntryRow({
  day, main, side, end,
}: {
  day?: string;
  main: React.ReactNode;
  side?: React.ReactNode;
  end?: React.ReactNode;
}) {
  const { theme } = useApp();
  return (
    <View style={[st.entry, { borderBottomColor: theme.line }, end ? st.entryEnd : null]}>
      {!!day && (
        <Text allowFontScaling={false} style={[st.entryDay, { color: theme.muted }]}>{day}</Text>
      )}
      <View style={st.entryMain}>{main}</View>
      {!!side && <View style={st.entrySide}>{side}</View>}
      {!!end && <View style={st.entryEndCol}>{end}</View>}
    </View>
  );
}

export const entryTitle = (color: string) => [st.entryTitle, { color }] as const;
export const entrySmall = (color: string) => [st.entrySmall, { color }] as const;

/**
 * The money a purchase is worth, written the way the row writes it: the coins the desk
 * credited, the rupees that bought them, and how it was paid.
 */
export function AskLines({ ask }: { ask: Ask }) {
  const { lang, t, theme } = useApp();
  return (
    <>
      <Text allowFontScaling={false} numberOfLines={1} style={[st.entryTitle, { color: theme.ink }]}>
        {`${ask.coins} ${t('coins')} · NPR ${ask.amount}`}
      </Text>
      <Text allowFontScaling={false} numberOfLines={1} style={[st.entrySmall, { color: theme.muted }]}>
        {(ask.method === 'bank' ? t('bankTransfer') : t('qrPay'))
          + ` · ${ask.reference} · ${ago(ask.ts, lang === 'ne' ? 'ne' : 'en')}`}
      </Text>
    </>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },

  // .wallet-top: 18 over 20 at the sides on a desktop, 14 at both on a phone.
  top: { paddingHorizontal: 14, paddingBottom: 0, borderBottomWidth: 1 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  back: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', marginLeft: -8, marginTop: 2 },
  topCopy: { flex: 1 },
  // .wallet-h1: 20 at 700, a hair tight.
  h1: { fontSize: 20, fontWeight: '700', letterSpacing: -0.2 },
  sub: { fontSize: 13, marginTop: 3 },
  balance: { alignItems: 'flex-end', gap: 1 },
  balanceLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.77 },
  // .wallet-balance-num at <=768px: 22.
  balanceNum: { fontSize: 22, fontWeight: '700', lineHeight: 26 },
  balanceNpr: { fontSize: 12 },

  // .wallet-tabs: the six names, 2 apart, scrollable, the 2px bar inset 10.
  tabs: { marginTop: 14 },
  tabsRow: { gap: 2, paddingRight: 8 },
  tab: { paddingHorizontal: 13, paddingVertical: 11, position: 'relative' },
  tabText: { fontSize: 13.5, fontWeight: '600' },
  tabOn: { fontWeight: '700' },
  tabLine: { position: 'absolute', left: 10, right: 10, bottom: 0, height: 2, borderRadius: 2 },

  off: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 12, marginTop: 10, marginBottom: 12 },
  offText: { fontSize: 13, lineHeight: 20 },

  note: { padding: 20, gap: 12 },
  noteText: { fontSize: 14 },
  noteCta: { alignSelf: 'flex-start', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10 },
  noteCtaText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },

  // .wallet-body at <=768px: 14 over 12 at the sides, the plates 14 apart.
  body: { paddingTop: 14, paddingBottom: 14, paddingHorizontal: 12, gap: 14, flexGrow: 1 },

  // .wallet-sec at <=768px: 14 of padding, the corner taken off a touch.
  sec: { borderWidth: 1, borderRadius: 10, padding: 14 },
  secHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
  secTitle: { fontSize: 14, fontWeight: '700' },
  secNote: { fontSize: 12.5 },
  secBody: { gap: 12 },

  // .wallet-figures at <=768px: 18 apart, the figure 17.
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: 18, paddingTop: 2, paddingBottom: 14, borderBottomWidth: 1, marginBottom: 4 },
  figure: { gap: 2 },
  figureNum: { fontSize: 17, fontWeight: '700', lineHeight: 21 },
  figureLabel: { fontSize: 11.5, letterSpacing: 0.58 },

  // .wallet-skel: 15 tall over a 6 corner, 12 of air above, below and between the bars.
  skels: { paddingVertical: 12, gap: 12 },
  skel: { height: 15, borderRadius: 6 },
  empty: { fontSize: 13.5, lineHeight: 20 },

  // .wallet-entry at <=768px: the row is allowed to wrap, and the date keeps its own width.
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, flexWrap: 'wrap' },
  entryEnd: { borderBottomWidth: 0 },
  entryDay: { fontSize: 12 },
  entryMain: { flex: 1, gap: 2, minWidth: 0 },
  entrySide: { alignItems: 'flex-end', gap: 6, flexShrink: 0 },
  entryEndCol: { alignItems: 'flex-end', gap: 2, flexShrink: 0 },
  entryTitle: { fontSize: 13.5, fontWeight: '600' },
  entrySmall: { fontSize: 12 },

  // .wallet-status
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  chipDot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.58 },
});
