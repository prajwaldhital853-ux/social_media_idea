import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, Image, Linking, Modal, Pressable, ScrollView,
  Share, StyleSheet, Text, TextInput, View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useApp } from '../lib/AppContext';
import { api } from '../lib/api';
import { Person, mapPerson } from '../lib/feed';
import useKeyboardBand from '../lib/useKeyboardBand';
import Avatar from './Avatar';
import Icon, { type IconName } from './Icon';

/**
 * The share sheet, ported from components/ShareDialog.tsx: the same head, the same
 * search, the same preview card, the same grid of faces that gets picked rather than
 * tapped once, the same one ask before anything leaves, and the same row of apps under
 * it. The site opens it as a dialog centred on a desk and a sheet at the foot on a phone;
 * either way it only fades in (`scaleIn` is an opacity keyframe), so the page behind never
 * shows through a panel on its way up.
 */

/** Who the last few shares went to, so the sheet opens with faces instead of a wait. */
const RECENT_KEY = 'exposing.native.shared-with';

export interface ShareArt {
  title: string;
  subtitle?: string;
  image?: string;
  video?: string;
}

interface Props {
  url: string;
  title: string;
  text?: string;
  preview?: ShareArt;
  /** A share to named people carries them; a link handed to another app carries nobody. */
  onShared: (people?: number[]) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

function asPerson(row: Record<string, unknown>): Person {
  return mapPerson(row);
}

function readRecent(raw: string | null): Person[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter(p => p && typeof p === 'object' && typeof p.username === 'string')
      .slice(0, 8) as Person[];
  } catch {
    return [];
  }
}

export default function ShareSheet({ url, title, text, preview, onShared, onClose, onToast }: Props) {
  const { theme, me, t } = useApp();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [picked, setPicked] = useState<Person[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [recent, setRecent] = useState<Person[]>([]);
  const [circles, setCircles] = useState<Person[]>([]);
  const { pad, foot, onLayout } = useKeyboardBand();
  const rise = useRef(new Animated.Value(0)).current;
  const shade = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    const load = () => {
      if (!live.current) return;
      void AsyncStorage.getItem(RECENT_KEY).then(raw => {
        if (live.current) setRecent(readRecent(raw));
      }).catch(() => { /* nothing kept yet */ });
      if (me?.username) {
        api.get<{ results: Record<string, unknown>[] }>(`/api/users/${me.username}/following/`)
          .then(page => { if (live.current) setCircles((page.results || []).map(asPerson).slice(0, 24)); })
          .catch(() => { /* a circle the door will not name leaves the sheet with just the apps */ });
      }
    };
    // The site's dialog already holds its faces the moment it opens, because reading
    // them cost it nothing. Here a stored list and a wire call asked in the same frame
    // as the panel spend the two hundred milliseconds the panel is spending on its way
    // in, so the sheet arrives and the people follow once it has landed.
    Animated.parallel([
      // `.modal-overlay { animation: fadeIn .2s }` and `.modal-content { animation:
      // scaleIn .2s }`, and both of those keyframes only move opacity.
      Animated.timing(shade, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }),
      Animated.timing(rise, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    ]).start(load);
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [me?.username, rise, shade]);

  // The same 220ms the dialog waits before it asks, so a person typing a name does
  // not put eight searches on the wire.
  useEffect(() => {
    const q = query.trim().replace(/^@/, '');
    if (timer.current) clearTimeout(timer.current);
    if (!q) { setFound(null); return undefined; }
    timer.current = setTimeout(() => {
      api.get<{ results: Record<string, unknown>[] }>('/api/users/', { q })
        .then(page => { if (live.current) setFound((page.results || []).map(asPerson).slice(0, 24)); })
        .catch(() => { if (live.current) setFound([]); });
    }, 220);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [query]);

  const keep = useCallback((person: Person) => {
    setRecent(prev => {
      const next = [person, ...prev.filter(p => p.username !== person.username)].slice(0, 8);
      void AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next)).catch(() => { /* storage refused */ });
      return next;
    });
  }, []);

  const toggle = (person: Person) => {
    setPicked(prev => prev.some(p => p.id === person.id)
      ? prev.filter(p => p.id !== person.id)
      : [...prev, person]);
    setConfirming(false);
  };

  const sendToAll = async () => {
    if (sending) return;
    setSending(true);
    const body = `${text || title}\n${url}`;
    const ok: number[] = [];
    for (const person of picked) {
      try {
        await api.post(`/api/messages/${person.username}/`, { text: body });
        ok.push(person.id);
        keep(person);
      } catch { /* one closed door does not stop the rest of the list */ }
    }
    setSending(false);
    if (!ok.length) { onToast(t('shareFailed')); return; }
    onToast(ok.length === 1
      ? t('shareSent', { name: picked[0].name || picked[0].username })
      : t('shareSentMany', { count: ok.length }));
    onShared(ok);
    onClose();
  };

  /**
   * Handing the link to another app is the whole of what this page can prove: the app
   * opened, so the link left. A row that refuses to open is said out loud rather than
   * left as a button that appears to do nothing.
   */
  const handoff = async (href: string, fallback?: string) => {
    try {
      await Linking.openURL(href);
      onShared();
      onClose();
    } catch {
      if (fallback) {
        try {
          await Linking.openURL(fallback);
          onShared();
          onClose();
          return;
        } catch { /* neither the app nor its site is reachable from here */ }
      }
      onToast(t('opensWeb'));
    }
  };

  /**
   * Instagram takes no share from a page at all, so its row hands the whole thing to the
   * phone's own panel, where the reader picks the app out of the list. A panel the reader
   * closed shared nobody and moves no number.
   */
  const panel = async () => {
    try {
      const done = await Share.share({ url, message: `${title}\n${text || ''}`.trim() });
      if (done.action !== 'sharedAction') return;
      onShared();
      onClose();
    } catch {
      onToast(url);
    }
  };

  /**
   * The site's `copy()`: the link goes to the clipboard, the toast says so, and the
   * dialog closes. Copying is not a share, so the number never moves for it, and a
   * refused clipboard falls back to showing the link instead of swallowing the tap.
   */
  const plainCopy = async () => {
    try {
      await Clipboard.setStringAsync(url);
      onToast(t('linkCopied'));
      onClose();
    } catch {
      onToast(url);
    }
  };

  const message = encodeURIComponent(`${text || title} ${url}`);
  const link = encodeURIComponent(url);
  const subject = encodeURIComponent(title);

  const apps: { key: string; label: string; mark?: IconName; word?: string; color: string; run: () => void }[] = [
    { key: 'copy', label: t('copyLink'), mark: 'link', color: theme.ink, run: () => { void plainCopy(); } },
    { key: 'whatsapp', label: 'WhatsApp', mark: 'phone', color: '#25D366', run: () => { void handoff(`https://wa.me/?text=${message}`); } },
    { key: 'facebook', label: 'Facebook', mark: 'fb', color: '#1877F2', run: () => { void handoff(`https://www.facebook.com/sharer/sharer.php?u=${link}`); } },
    { key: 'messenger', label: 'Messenger', mark: 'msg', color: '#0084FF', run: () => { void handoff(`fb-messenger://share/?link=${link}`, 'https://www.messenger.com/'); } },
    { key: 'instagram', label: 'Instagram', mark: 'camera', color: '#E1306C', run: () => { void panel(); } },
    { key: 'email', label: 'Email', mark: 'send', color: theme.ink, run: () => { void handoff(`mailto:?subject=${subject}&body=${message}`); } },
    { key: 'x', label: 'X', word: 'X', color: theme.ink, run: () => { void handoff('https://twitter.com/intent/tweet?text=' + message); } },
  ];

  const people = found ?? (recent.length ? recent : circles);
  const heading = found ? t('shareSearch') : recent.length ? t('shareRecent') : t('shareFollow');
  const host = url.replace(/^https?:\/\//, '').split('/')[0];

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Animated.View onLayout={onLayout} style={[s.overlay, { opacity: shade, paddingBottom: pad + 10 + foot }]}>
        <Pressable style={s.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <View style={s.band}>
          <Animated.View
            style={[
              s.sheet,
              {
                backgroundColor: theme.paper,
                opacity: rise,
              },
            ]}
          >
            <View style={[s.head, { borderBottomColor: theme.line }]}>
              <Pressable onPress={onClose} style={s.close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('close')}>
                <Icon name="x" size={20} color={theme.ink} />
              </Pressable>
              <Text allowFontScaling={false} style={[s.headText, { color: theme.ink }]}>{t('share')}</Text>
              <View style={s.headSpacer} />
            </View>

            <View style={[s.search, { backgroundColor: theme.surface, borderColor: theme.line }]}>
              <Icon name="search" size={18} color={theme.muted} />
              <TextInput
                value={query}
                onChangeText={(v) => { setQuery(v); setConfirming(false); }}
                placeholder={t('shareSearch')}
                placeholderTextColor={theme.muted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={[s.searchInput, { color: theme.ink }]}
              />
              {!!query && (
                <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('close')}>
                  <Icon name="x" size={15} color={theme.muted} />
                </Pressable>
              )}
            </View>

            {!!preview && (
              <View style={[s.preview, { backgroundColor: theme.surface }]}>
                <View style={s.art}>
                  {preview.image ? (
                    <Image source={{ uri: preview.image }} style={s.artFill} resizeMode="cover" resizeMethod="resize" />
                  ) : preview.video ? (
                    <View style={[s.artFill, { backgroundColor: '#0B0F14' }]}>
                      <Icon name="play" size={22} color="#FFFFFF" />
                    </View>
                  ) : (
                    <View style={[s.artFill, { backgroundColor: theme.tint, alignItems: 'center', justifyContent: 'center' }]}>
                      <Icon name="photo" size={22} color={theme.muted} />
                    </View>
                  )}
                </View>
                <View style={s.previewCopy}>
                  <Text allowFontScaling={false} numberOfLines={2} style={[s.previewTitle, { color: theme.ink }]}>{preview.title}</Text>
                  {!!preview.subtitle && (
                    <Text allowFontScaling={false} numberOfLines={2} style={[s.previewSub, { color: theme.muted }]}>{preview.subtitle}</Text>
                  )}
                  <Text allowFontScaling={false} numberOfLines={1} style={[s.previewHost, { color: theme.muted }]}>{host}</Text>
                </View>
              </View>
            )}

            <ScrollView style={s.people} keyboardShouldPersistTaps="handled" contentContainerStyle={s.peopleBody}>
              {confirming ? (
                <View style={s.confirm}>
                  <View style={s.faces}>
                    {picked.slice(0, 4).map(person => (
                      <Avatar
                        key={person.id}
                        person={{ id: person.id, name: person.name, username: person.username, avatar: person.avatar }}
                        size={picked.length === 1 ? 64 : 44}
                      />
                    ))}
                    {picked.length > 4 && (
                      <View style={[s.more, { backgroundColor: theme.surface }]}>
                        <Text style={[s.moreText, { color: theme.ink }]}>{`+${picked.length - 4}`}</Text>
                      </View>
                    )}
                  </View>
                  <Text allowFontScaling={false} style={[s.confirmAsk, { color: theme.ink }]}>
                    {picked.length === 1
                      ? t('shareConfirm', { name: picked[0].name || picked[0].username })
                      : t('shareConfirmMany', { count: picked.length })}
                  </Text>
                  <Text allowFontScaling={false} numberOfLines={2} style={[s.confirmHandle, { color: theme.muted }]}>
                    {picked.length === 1
                      ? `@${picked[0].username}`
                      : picked.map(p => p.name || p.username).join(', ')}
                  </Text>
                  <View style={s.confirmActions}>
                    <Pressable
                      onPress={() => setConfirming(false)}
                      disabled={sending}
                      style={[s.ghost, { borderColor: theme.line }]}
                      accessibilityRole="button"
                    >
                      <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('cancel')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void sendToAll()}
                      disabled={sending}
                      style={[s.send, { backgroundColor: theme.brand, opacity: sending ? 0.6 : 1 }]}
                      accessibilityRole="button"
                    >
                      <Icon name="send" size={16} color={theme.onBrand} />
                      <Text allowFontScaling={false} style={[s.sendText, { color: theme.onBrand }]}>{t('send')}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : !!me && (
                <>
                  <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{heading}</Text>
                  {people.length === 0 ? (
                    <Text style={[s.empty, { color: theme.muted }]}>{t('shareSearch')}</Text>
                  ) : (
                    <View style={s.grid}>
                      {people.map(person => {
                        const on = picked.some(p => p.id === person.id);
                        return (
                          <Pressable
                            key={person.id}
                            onPress={() => toggle(person)}
                            style={[s.person, on ? { backgroundColor: theme.brandTint } : null]}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                          >
                            <Avatar
                              person={{ id: person.id, name: person.name, username: person.username, avatar: person.avatar }}
                              size={58}
                            />
                            <Text
                              allowFontScaling={false}
                              numberOfLines={2}
                              style={[s.personName, { color: on ? theme.brand : theme.ink, textAlign: 'center' }]}
                            >
                              {person.name || person.username}
                            </Text>
                            {on && (
                              <View style={[s.pick, { backgroundColor: theme.brand }]}>
                                <Icon name="check" size={13} color={theme.onBrand} />
                              </View>
                            )}
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </>
              )}
            </ScrollView>

            {picked.length > 0 && !confirming && (
              <View style={[s.sendbar, { borderTopColor: theme.line }]}>
                <Text allowFontScaling={false} numberOfLines={1} style={[s.sendbarNames, { color: theme.muted }]}>
                  {picked.map(p => p.name || p.username).join(', ')}
                </Text>
                <Pressable
                  onPress={() => setConfirming(true)}
                  style={[s.send, { backgroundColor: theme.brand }]}
                  accessibilityRole="button"
                >
                  <Icon name="send" size={16} color={theme.onBrand} />
                  <Text allowFontScaling={false} style={[s.sendText, { color: theme.onBrand }]}>{t('send')}</Text>
                </Pressable>
              </View>
            )}

            <View style={[s.apps, { borderTopColor: theme.line }]}>
              <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('shareVia')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.appRow}>
                {apps.map(app => (
                  <Pressable key={app.key} onPress={app.run} style={s.app} accessibilityRole="button" accessibilityLabel={app.label}>
                    <View style={[s.mark, { backgroundColor: theme.surface }]}>
                      {app.word ? (
                        <Text allowFontScaling={false} style={[s.markWord, { color: app.color }]}>{app.word}</Text>
                      ) : (
                        <Icon name={app.mark as IconName} size={22} color={app.color} />
                      )}
                    </View>
                    <Text allowFontScaling={false} numberOfLines={1} style={[s.appLabel, { color: theme.ink }]}>{app.label}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </Animated.View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  // The site's mobile share dialog is bottom-anchored inside an overlay padded
  // `10px 8px calc(10px + env(safe-area-inset-bottom))`, so the card sits on the base of
  // the band the keys leave it, with the same margin on both sides and none of its own.
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 8, paddingTop: 10 },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(6,8,11,0.55)' },
  // `grid-template-columns: minmax(0, 1fr)` and `width: min(560px, 100%)`: the sheet is
  // the overlay's own child, and the band the padding leaves is the tallest it may grow.
  band: { width: '100%', maxWidth: 560, maxHeight: '100%' },
  sheet: {
    width: '100%',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.28,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: -10 },
    elevation: 24,
  },

  head: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  headText: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '800' },
  headSpacer: { width: 32 },
  close: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, padding: 0 },

  preview: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 14 },
  art: { width: 72, height: 72, borderRadius: 10, overflow: 'hidden', backgroundColor: '#0B0F14', alignItems: 'center', justifyContent: 'center' },
  artFill: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  previewCopy: { flex: 1, minWidth: 0, gap: 2 },
  previewTitle: { fontSize: 14.5, fontWeight: '700' },
  previewSub: { fontSize: 12.5, lineHeight: 17 },
  previewHost: { fontSize: 12 },

  people: { flexGrow: 0 },
  peopleBody: { paddingVertical: 2 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 8 },
  empty: { fontSize: 13, paddingVertical: 18, textAlign: 'center' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  person: {
    position: 'relative',
    width: '23.5%',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    gap: 6,
  },
  personName: { fontSize: 12.5, fontWeight: '600', lineHeight: 16 },
  pick: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },

  confirm: { alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 190, paddingVertical: 12 },
  faces: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  more: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 14, fontWeight: '800' },
  confirmAsk: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  confirmHandle: { fontSize: 12.5, textAlign: 'center', maxWidth: 280 },
  confirmActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },

  ghost: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  ghostText: { fontSize: 13.5, fontWeight: '700' },
  send: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  sendText: { fontSize: 13.5, fontWeight: '800' },

  sendbar: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, paddingTop: 10 },
  sendbarNames: { flex: 1, minWidth: 0, fontSize: 12.5 },

  apps: { borderTopWidth: 1, paddingTop: 10 },
  appRow: { gap: 2, paddingRight: 4 },
  app: { width: 72, alignItems: 'center', gap: 6, paddingVertical: 4 },
  mark: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  markWord: { fontSize: 20, fontWeight: '800' },
  appLabel: { fontSize: 12, fontWeight: '600', maxWidth: 70 },
});
