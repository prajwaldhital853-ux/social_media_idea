import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';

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

export function TopBar({
  onDrawer,
  onSearch,
  onBell,
  unread,
}: {
  onDrawer: () => void;
  onSearch: () => void;
  onBell: () => void;
  unread: number;
}) {
  const { theme, mode, setMode, t } = useApp();
  const insets = useSafeAreaInsets();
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
        <Ionicons name="menu" size={20} color={theme.ink} />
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
        <Ionicons name="search" size={16} color={theme.muted} />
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
        <Ionicons name="notifications-outline" size={20} color={theme.ink} />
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
        <Ionicons
          name={mode === 'dark' ? 'moon' : 'sunny-outline'}
          size={20}
          color={theme.ink}
        />
      </Pressable>
    </View>
  );
}

const TABS: { key: string; label: 'home' | 'video' | 'messages' | 'marketplace' | 'profile'; icon: keyof typeof IONS }[] = [
  { key: '/', label: 'home', icon: 'home' },
  { key: '/video', label: 'video', icon: 'video' },
  { key: '/messages', label: 'messages', icon: 'chat' },
  { key: '/marketplace', label: 'marketplace', icon: 'store' },
  { key: '/me', label: 'profile', icon: 'person' },
];

const IONS = {
  home: ['home-outline', 'home'],
  video: ['videocam-outline', 'videocam'],
  chat: ['chatbubble-ellipses-outline', 'chatbubble-ellipses'],
  store: ['storefront-outline', 'storefront'],
  person: ['person-outline', 'person'],
} as const;

export function BottomNav({
  active,
  onTab,
  unreadMsg,
  feedNew,
}: {
  active: string;
  onTab: (key: string) => void;
  unreadMsg: number;
  feedNew: number;
}) {
  const { theme, t } = useApp();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        s.nav,
        {
          backgroundColor: theme.paper,
          borderTopColor: theme.line,
          paddingBottom: 6 + insets.bottom,
        },
      ]}
    >
      {TABS.map(tab => {
        const on = tab.key === active;
        const fresh = tab.key === '/' && feedNew > 0 ? feedNew : 0;
        const chat = tab.key === '/messages' ? unreadMsg : 0;
        const [off, solid] = IONS[tab.icon];
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={t(tab.label)}
            accessibilityState={{ selected: on }}
            onPress={() => onTab(tab.key)}
            style={s.tab}
          >
            <Ionicons name={on ? solid : off} size={24} color={on ? theme.brand : theme.muted} />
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
    </View>
  );
}

/** The round Post button: 54 at the top of the feed, 48 once the reader starts going down. */
export function PostFab({
  compact,
  onPress,
}: {
  compact: boolean;
  onPress: () => void;
}) {
  const { theme } = useApp();
  const insets = useSafeAreaInsets();
  const size = compact ? 48 : 54;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Create post or reel"
      onPress={onPress}
      style={({ pressed }) => [
        s.fab,
        {
          width: size,
          height: size,
          right: 16,
          bottom: 76 + insets.bottom,
          backgroundColor: pressed ? theme.brandD : theme.brand,
          shadowColor: theme.brandRing,
        },
      ]}
    >
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        style={{
          position: 'absolute',
          fontSize: 13,
          fontWeight: '700',
          color: theme.onBrand,
          opacity: compact ? 0 : 1,
          transform: [{ scale: compact ? 0.65 : 1 }],
        }}
      >
        Post
      </Text>
      <Ionicons
        name="add"
        size={25}
        color={theme.onBrand}
        style={{ opacity: compact ? 1 : 0, transform: [{ rotate: compact ? '0deg' : '-90deg' }, { scale: compact ? 1 : 0.6 }] }}
      />
    </Pressable>
  );
}

/** The one dark pill the app speaks in. Never a system dialog. */
export function Toast({ message, floor }: { message: string; floor: number }) {
  const { theme } = useApp();
  if (!message) return null;
  return (
    <View
      pointerEvents="none"
      style={[s.toast, { bottom: floor + 16, borderColor: theme.line }]}
      accessibilityRole="alert"
    >
      <Text style={[s.toastText, { color: theme.ink }]}>{message}</Text>
    </View>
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
  badgeTab: { top: 0, right: 10 },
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
    right: 12,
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
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 5 },
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '86%',
    backgroundColor: 'rgba(24,26,30,0.98)',
    borderWidth: 1,
    borderRadius: 9999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  toastText: { fontSize: 13 },
});
