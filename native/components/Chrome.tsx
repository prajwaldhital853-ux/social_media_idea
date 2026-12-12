import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { useBadgeBeat, useChatStore } from '../lib/chatStore';
import { useNewCount } from '../lib/newCount';
import { useNotes } from '../lib/notifications';
import Icon, { type IconName } from './Icon';

/**
 * The three bars the phone site wears: the top bar with the brand, the search pill
 * and the bell, the round Post button over the feed, and the five-tab menu along the
 * foot. Every height, gap and colour here is the one in globals.css.
 */

export const TOP_BAR = 56;
export const BOTTOM_BAR = 64;

// The wordmark is the site's own PNG, at the 30px the mobile bar gives it. The two
// files carry the same 1200x544 shape, so one width serves both themes.
const LOGO = require('../assets/logo.png');
const LOGO_DARK = require('../assets/logo-dark.png');
const BRAND_H = 30;
const BRAND_W = Math.round(BRAND_H * (1200 / 544));

export const TopBar = React.memo(function TopBar({
  onDrawer,
  onSearch,
  onBell,
}: {
  onDrawer: () => void;
  onSearch: () => void;
  onBell: () => void;
}) {
  const { theme, mode, setMode, t } = useApp();
  const insets = useSafeAreaInsets();
  // The bell reads the notification store, which knows the moment a read was asked
  // for: a bar that waited on the badge beat would keep its number up for a quarter
  // of a minute after the page had already been marked.
  const { unread } = useNotes();
  useBadgeBeat();
  return (
    <View
      style={[
        s.top,
        {
          paddingTop: insets.top,
          // The bar is 56 of content under the status bar, not 56 including it.
          height: TOP_BAR + insets.top,
          backgroundColor: theme.paper,
          borderBottomColor: theme.line,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open menu"
        onPress={onDrawer}
        style={[s.circle, { backgroundColor: theme.tint }]}
      >
        <Icon name="menu" size={20} color={theme.ink} />
      </Pressable>
      <View style={s.brand}>
        <Image
          source={mode === 'dark' ? LOGO_DARK : LOGO}
          accessibilityLabel="Exposing"
          resizeMode="contain"
          style={{ width: BRAND_W, height: BRAND_H }}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Search Exposing"
        onPress={onSearch}
        style={[s.search, { backgroundColor: theme.surface }]}
      >
        <Icon name="search" size={16} color={theme.muted} />
        <Text allowFontScaling={false} numberOfLines={1} style={[s.searchText, { color: theme.muted }]}>
          {t('search')} Exposing
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('notifications')}
        onPress={onBell}
        style={[s.circle, { backgroundColor: theme.tint }]}
      >
        <Icon name="bell" size={20} color={theme.ink} />
        {unread > 0 && (
          <View style={[s.badge, { backgroundColor: theme.brand }]}>
            <Text allowFontScaling={false} style={s.badgeText}>
              {unread > 9 ? '9+' : unread}
            </Text>
          </View>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('appearance')}
        onPress={() => setMode(mode === 'dark' ? 'light' : 'dark')}
        style={[s.circle, { backgroundColor: theme.tint }]}
      >
        <Icon name={mode === 'dark' ? 'moon' : 'sun'} size={20} color={theme.ink} />
      </Pressable>
    </View>
  );
});

// The site keeps one glyph per tab and only changes its colour: `IC.home`, `IC.video`,
// `IC.msg`, `IC.store`, `IC.user`, active or not.
const TABS: { key: string; label: 'home' | 'video' | 'messages' | 'marketplace' | 'profile'; icon: IconName }[] = [
  { key: '/', label: 'home', icon: 'home' },
  { key: '/video', label: 'video', icon: 'video' },
  { key: '/messages', label: 'messages', icon: 'msg' },
  { key: '/marketplace', label: 'marketplace', icon: 'store' },
  { key: '/me', label: 'profile', icon: 'user' },
];

// The reels shelf repaints the bar over its own black page. `.reels-nav .mobile-nav`
// re-declares the palette in place, so the tab strip goes dark with it.
const NAV_DARK = {
  paper: '#0B0D10',
  ink: '#F2F4F7',
  muted: '#A6ADB6',
  line: 'rgba(255,255,255,.1)',
  brand: '#FF5D6C',
  surface: 'rgba(255,255,255,.07)',
  tint: 'rgba(255,255,255,.06)',
};

// The strip's own height without the phone's bar: 4 of air over the 48 a tab needs,
// the hairline, and the 6 below it. `BOTTOM_BAR` is the room a page leaves for it.
const RAIL = 4 + 48 + 1 + 6;

export const BottomNav = React.memo(function BottomNav({
  active,
  onTab,
  onDark,
}: {
  active: string;
  onTab: (key: string) => void;
  onDark?: boolean;
}) {
  const { theme: base, t } = useApp();
  // Both counters come out of the stores rather than the page's props: the tallies
  // have to stay on the bar while the reader is anywhere else.
  const unreadMsg = useChatStore().unread;
  const feedNew = useNewCount('feed');
  const reelsNew = useNewCount('reels');
  useBadgeBeat();
  const theme = useMemo(() => (onDark ? { ...base, ...NAV_DARK } : base), [base, onDark]);
  const insets = useSafeAreaInsets();
  // The site drops its tab strip the moment a field takes the phone's keys, and the
  // reader types over the list instead of over five faces they cannot reach
  // (`components/MobileNav.tsx`, painted by `.mobile-nav.kb-hide`). The strip here sits
  // in the flow rather than floating over it, so its height has to go with it: leaving
  // the band standing is what pushed the search box up under the keypad.
  const [keys, setKeys] = useState(false);
  const away = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', e => setKeys((e.endCoordinates?.height || 0) > 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeys(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  useEffect(() => {
    Animated.timing(away, {
      toValue: keys ? 1 : 0,
      duration: 200,
      easing: Easing.inOut(Easing.quad),
      // The height is a layout property, so the whole fade rides the JS driver.
      useNativeDriver: false,
    }).start();
  }, [keys, away]);
  return (
    <Animated.View
      pointerEvents={keys ? 'none' : 'auto'}
      style={[
        s.nav,
        {
          backgroundColor: theme.paper,
          borderTopColor: theme.line,
          paddingBottom: 6 + insets.bottom,
          height: away.interpolate({ inputRange: [0, 1], outputRange: [RAIL + insets.bottom, 0] }),
          opacity: away.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
          overflow: 'hidden',
        },
      ]}
    >
      {TABS.map(tab => {
        const on = tab.key === active;
        const fresh = tab.key === '/' && feedNew > 0
          ? feedNew
          : tab.key === '/video' && reelsNew > 0 ? reelsNew : 0;
        const chat = tab.key === '/messages' ? unreadMsg : 0;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={t(tab.label)}
            accessibilityState={{ selected: on }}
            onPress={() => onTab(tab.key)}
            style={s.tab}
          >
            <Icon name={tab.icon} size={24} color={on ? theme.brand : theme.muted} />
            {fresh > 0 && (
              <View style={s.new}>
                <Text allowFontScaling={false} style={s.newText}>
                  {fresh > 99 ? '99+' : `+${fresh}`}
                </Text>
              </View>
            )}
            {chat > 0 && (
              <View style={[s.badge, s.badgeTab, { backgroundColor: theme.brand }]}>
                <Text allowFontScaling={false} style={s.badgeText}>
                  {chat > 9 ? '9+' : chat}
                </Text>
              </View>
            )}
            {on ? <View style={[s.underline, { backgroundColor: theme.brand }]} /> : null}
          </Pressable>
        );
      })}
    </Animated.View>
  );
});

/**
 * The round Post button: 54 at the top of the feed, 48 once the reader starts going
 * down, with the word "Post" giving way to a plus. The site crosses these with one
 * 240ms transition, so the whole swap rides a single animated value rather than
 * jumping between two static trees the way the first port did.
 */
export const PostFab = React.memo(function PostFab({
  compact,
  onPress,
}: {
  compact: boolean;
  onPress: () => void;
}) {
  const { theme } = useApp();
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(compact ? 1 : 0)).current;
  const pressed = useRef(new Animated.Value(0)).current;
  const [labelOn, plusOn] = useRef([
    new Animated.Value(compact ? 0 : 1),
    new Animated.Value(compact ? 1 : 0),
  ]).current;

  useEffect(() => {
    const to = compact ? 1 : 0;
    Animated.parallel([
      Animated.timing(anim, { toValue: to, duration: 240, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(labelOn, { toValue: to ? 0 : 1, duration: 180, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(plusOn, { toValue: to ? 1 : 0, duration: 180, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [compact, anim, labelOn, plusOn]);

  // The box shrinks 54 to 48, which a native-driven transform says as a scale.
  const boxScale = anim.interpolate({ inputRange: [0, 1], outputRange: [1, 48 / 54] });
  const labelScale = labelOn.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] });
  const plusScale = plusOn.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  const plusTurn = plusOn.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] });
  const pressScale = pressed.interpolate({ inputRange: [0, 1], outputRange: [1, 0.94] });

  return (
    <Animated.View
      style={[
        s.fab,
        {
          bottom: 76 + insets.bottom,
          backgroundColor: theme.brand,
          shadowColor: theme.brandRing,
          transform: [{ scale: boxScale }, { scale: pressScale }],
        },
      ]}
    >
      {/* The site's `<button>` holds both its own spans, so a touch that lands on the
          word or the plus still bubbles to the button. A sibling does not: the faded
          "Post" text kept the middle of the circle to itself, and `pointerEvents`
          asked of a Text is a prop the text view never reads. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Create post or reel"
        onPress={onPress}
        onPressIn={() => Animated.timing(pressed, { toValue: 1, duration: 120, useNativeDriver: true }).start()}
        onPressOut={() => Animated.timing(pressed, { toValue: 0, duration: 180, useNativeDriver: true }).start()}
        style={s.fabHit}
      >
        <Animated.Text
          allowFontScaling={false}
          numberOfLines={1}
          style={[
            s.fabLabel,
            { color: theme.onBrand, pointerEvents: 'none', opacity: labelOn, transform: [{ scale: labelScale }] },
          ]}
        >
          Post
        </Animated.Text>
        <Animated.View
          pointerEvents="none"
          style={{ opacity: plusOn, transform: [{ rotate: plusTurn }, { scale: plusScale }] }}
        >
          <Icon name="plus" size={25} color={theme.onBrand} />
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
});

/**
 * The one dark pill the app speaks in. The site paints it with the page's own ink
 * and writes the words in paper, so it survives a switch of theme: a fixed black
 * bar with ink-coloured text was invisible on the dark page and unreadable on the light one.
 */
export function Toast({ message, floor, onClose }: { message: string; floor: number; onClose: () => void }) {
  const { theme } = useApp();
  const insets = useSafeAreaInsets();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!message) { rise.setValue(0); return; }
    Animated.timing(rise, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [message, rise]);

  if (!message) return null;
  return (
    <Animated.View
      pointerEvents="box-none"
      accessibilityRole="alert"
      style={[
        s.toastWrap,
        // The phone's own bar covers the foot of the screen, and a pill at the strip's
        // edge there hides its close button behind the nav: ride above it the way the
        // Post button does.
        { bottom: floor + 16 + insets.bottom, opacity: rise, transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] },
      ]}
    >
      <View style={[s.toast, { backgroundColor: theme.ink }]}>
        <Text style={[s.toastText, { color: theme.paper }]}>{message}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={8} style={s.toastX}>
          <Icon name="x" size={17} color={theme.paper} style={{ opacity: 0.65 }} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: TOP_BAR,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
  },
  brand: { flexShrink: 0 },
  circle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  search: {
    flex: 1,
    minHeight: 36,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  searchText: { fontSize: 12, flex: 1 },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeTab: { top: 0, right: 16 },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  nav: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'stretch',
    paddingTop: 4,
    paddingHorizontal: 6,
    borderTopWidth: 1,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingTop: 10,
    paddingBottom: 14,
    position: 'relative',
  },
  underline: {
    position: 'absolute',
    bottom: 4,
    width: 32,
    height: 3,
    borderRadius: 3,
    alignSelf: 'center',
  },
  new: {
    position: 'absolute',
    top: 4,
    right: 16,
    minWidth: 18,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: '#D93025',
    alignItems: 'center',
    justifyContent: 'center',
  },
  newText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  fab: {
    position: 'absolute',
    right: 16,
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 5 },
  },
  fabHit: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabLabel: {
    position: 'absolute',
    fontSize: 13,
    fontWeight: '700',
  },
  toastWrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    alignItems: 'center',
  },
  toast: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  toastText: { flex: 1, fontSize: 13, fontWeight: '500', lineHeight: 18 },
  toastX: { padding: 2 },
});
