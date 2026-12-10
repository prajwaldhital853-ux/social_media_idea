import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Easing, Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { API_BASE } from '../lib/api';
import { clearGraph, clearSaves } from '../lib/graph';
import { forgetShelf } from '../lib/market';
import { clearWallet } from '../lib/wallet';
import Avatar from './Avatar';
import Icon, { type IconName } from './Icon';

/**
 * The menu the phone site slides in from the left. Its width, every padding and the
 * slide itself are the `.drawer` numbers in globals.css. The doors the app has no
 * page behind yet hand the reader over to the website instead of going dead.
 */

const LOGO = require('../assets/logo.png');
const LOGO_DARK = require('../assets/logo-dark.png');
const BRAND_H = 38;
const BRAND_W = Math.round(BRAND_H * (1200 / 544));

const GLYPHS: Record<string, IconName> = {
  person: 'user',
  chat: 'msg',
  bookmark: 'bookmark',
  calendar: 'calendar',
  wallet: 'wallet',
  video: 'video',
  store: 'store',
  gear: 'gear',
};

type Glyph = keyof typeof GLYPHS;

interface Props {
  open: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
  /** The rows on screen were read for the seat that just ended. */
  onSignedOut: () => void;
}

function MenuSheet({ open, onClose, onToast, onSignedOut }: Props) {
  const { me, theme, t, lang, setLang, mode, setMode, signOut } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(open);
  const [busy, setBusy] = useState(false);
  const width = Math.min(320, Dimensions.get('window').width * 0.86);

  /**
   * The site's own `cubic-bezier(.2,.9,.3,1)` over 240ms, on the native driver. It used
   * to start in the same commit as the window it appears in, so the first frames of the
   * slide were spent laying out the modal instead of moving the panel, which is the stutter
   * a hand reads as lag. One frame of air is what the opening needed.
   */
  const run = useCallback((to: number, done?: () => void) => {
    Animated.timing(slide, {
      toValue: to,
      duration: 240,
      easing: Easing.bezier(0.2, 0.9, 0.3, 1),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && done) done();
    });
  }, [slide]);

  useEffect(() => {
    if (!open) { run(0, () => setShown(false)); return undefined; }
    setShown(true);
    const frame = requestAnimationFrame(() => run(1));
    return () => cancelAnimationFrame(frame);
  }, [open, run]);

  const openWeb = (path: string) => {
    onClose();
    onToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  };

  const links: { key: string; label: string; icon: Glyph; path: string; native?: boolean }[] = [
    ...(me?.username ? [{ key: 'profile', label: t('profile'), icon: 'person' as Glyph, path: `/u/${me.username}`, native: true }] : []),
    { key: 'messages', label: t('messages'), icon: 'chat' as Glyph, path: '/messages' },
    { key: 'saved', label: t('saved'), icon: 'bookmark' as Glyph, path: '/saved', native: true },
    ...(me ? [{ key: 'scheduled', label: t('scheduled'), icon: 'calendar' as Glyph, path: '/scheduled', native: true }] : []),
    { key: 'wallet', label: t('wallet'), icon: 'wallet' as Glyph, path: '/wallet', native: true },
    { key: 'video', label: t('video'), icon: 'video' as Glyph, path: '/video', native: true },
    { key: 'market', label: t('marketplace'), icon: 'store' as Glyph, path: '/marketplace', native: true },
    { key: 'settings', label: t('settings'), icon: 'gear' as Glyph, path: '/settings', native: true },
  ];

  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await signOut();
      clearGraph();
      clearSaves();
      clearWallet();
      forgetShelf();
    } finally {
      setBusy(false);
      onClose();
      onSignedOut();
    }
  };

  const row = (pressed: boolean) => [s.link, pressed ? { backgroundColor: theme.tint } : null];

  return (
    <Modal visible={shown} transparent animationType="none" onRequestClose={onClose}>
      <View style={s.root} pointerEvents="box-none">
        <Animated.View style={[s.shade, { opacity: slide, backgroundColor: 'rgba(15,20,25,0.4)' }]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={t('close')} onPress={onClose} />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            s.panel,
            {
              backgroundColor: theme.paper,
              paddingBottom: 16 + insets.bottom,
              transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-width * 1.05, 0] }) }],
            },
          ]}
        >
          <View style={s.brand}>
            <Image
              source={mode === 'dark' ? LOGO_DARK : LOGO}
              resizeMode="contain"
              accessibilityLabel="Exposing"
              style={{ width: BRAND_W, height: BRAND_H }}
            />
          </View>
          <View style={s.head}>
            <Text allowFontScaling={false} style={[s.title, { color: theme.ink }]}>{t('more')}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('close')}
              onPress={onClose}
              style={({ pressed }) => [s.close, pressed ? { backgroundColor: theme.tint } : null]}
            >
              <Icon name="x" size={20} color={theme.ink} />
            </Pressable>
          </View>

          {me && (
            <Pressable
              accessibilityRole="link"
              onPress={() => { onClose(); if (me.username) router.push(`/u/${me.username}`); }}
              style={({ pressed }) => [s.profile, { backgroundColor: theme.surface }, pressed ? s.dim : null]}
            >
              <Avatar
                person={{ id: me.id, name: me.name || me.username, username: me.username, avatar: me.avatar }}
                size={48}
              />
              <View style={s.proText}>
                <Text allowFontScaling={false} numberOfLines={1} style={[s.profileName, { color: theme.ink }]}>
                  {me.name || me.username}
                </Text>
                <Text allowFontScaling={false} numberOfLines={1} style={[s.profileHandle, { color: theme.muted }]}>
                  @{me.username}
                </Text>
              </View>
            </Pressable>
          )}

          <ScrollView contentContainerStyle={s.nav} showsVerticalScrollIndicator={false}>
            {links.map(item => (
              <Pressable
                key={item.key}
                accessibilityRole="link"
                accessibilityLabel={item.label}
                onPress={() => {
                  // A door the app has its own screen for opens in the app; the rest
                  // still live on the site.
                  const native = item.native || item.path === '/messages';
                  if (native) { onClose(); router.push(item.path); return; }
                  openWeb(item.path);
                }}
                style={({ pressed }) => row(pressed)}
              >
                <Icon name={GLYPHS[item.icon]} size={22} color={theme.ink} />
                <Text allowFontScaling={false} style={[s.linkText, { color: theme.ink }]}>{item.label}</Text>
              </Pressable>
            ))}

            <View style={[s.foot, { borderTopColor: theme.line }]}>
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel={mode === 'dark' ? t('lightMode') : t('darkMode')}
                accessibilityState={{ selected: mode === 'dark' }}
                onPress={() => setMode(mode === 'dark' ? 'light' : 'dark')}
                style={({ pressed }) => row(pressed)}
              >
                <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={22} color={theme.ink} />
                <Text allowFontScaling={false} style={[s.linkText, { color: theme.ink }]}>
                  {mode === 'dark' ? t('lightMode') : t('darkMode')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={lang === 'en' ? 'नेपाली' : 'English'}
                onPress={() => setLang(lang === 'en' ? 'ne' : 'en')}
                style={({ pressed }) => row(pressed)}
              >
                <Text allowFontScaling={false} style={[s.lang, { color: theme.ink }]}>{lang === 'en' ? 'ने' : 'EN'}</Text>
                <Text allowFontScaling={false} style={[s.linkText, { color: theme.ink }]}>
                  {lang === 'en' ? 'नेपाली' : 'English'}
                </Text>
              </Pressable>
              {me ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void leave()}
                  style={({ pressed }) => row(pressed)}
                >
                  <Icon name="logout" size={22} color={theme.red} />
                  <Text allowFontScaling={false} style={[s.linkText, { color: theme.red }]}>
                    {busy ? '...' : t('logout')}
                  </Text>
                </Pressable>
              ) : (
                <>
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => { onClose(); router.push('/'); }}
                    style={({ pressed }) => row(pressed)}
                  >
                    <Icon name="user" size={22} color={theme.ink} />
                    <Text allowFontScaling={false} style={[s.linkText, { color: theme.ink }]}>{t('signIn')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => { onClose(); router.push('/signup'); }}
                    style={({ pressed }) => row(pressed)}
                  >
                    <Icon name="plus" size={22} color={theme.ink} />
                    <Text allowFontScaling={false} style={[s.linkText, { color: theme.ink }]}>{t('signUp')}</Text>
                  </Pressable>
                </>
              )}
            </View>
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  shade: { ...StyleSheet.absoluteFill },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '86%',
    maxWidth: 320,
    paddingTop: 8,
    paddingHorizontal: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 16,
  },
  brand: { paddingLeft: 4, paddingTop: 2, paddingBottom: 4 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  title: { fontSize: 18, fontWeight: '800' },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  profile: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    padding: 12,
    marginHorizontal: 4,
    marginTop: 4,
    marginBottom: 12,
    borderRadius: 16,
  },
  proText: { flex: 1 },
  profileName: { fontSize: 15, fontWeight: '700' },
  profileHandle: { fontSize: 13, marginTop: 1 },
  dim: { opacity: 0.92 },
  nav: { gap: 2, paddingBottom: 8 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12, borderRadius: 12 },
  linkText: { fontSize: 16, fontWeight: '600' },
  foot: { marginTop: 12, gap: 4, paddingTop: 12, borderTopWidth: 1 },
  lang: { width: 22, textAlign: 'center', fontSize: 12, fontWeight: '800' },
});

export default React.memo(MenuSheet);
