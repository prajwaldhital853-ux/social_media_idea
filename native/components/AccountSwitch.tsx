import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Dimensions, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useApp } from '../lib/AppContext';
import { ApiError, api, mediaUrl } from '../lib/api';
import { noteStep } from '../lib/ErrorGuard';
import { clearGraph, clearSaves } from '../lib/graph';
import { quietAll } from '../lib/mediaVoice';
import { forgetShelf } from '../lib/market';
import { clearWallet } from '../lib/wallet';
import Avatar from './Avatar';
import Icon from './Icon';
import Popover, { type Anchor } from './Popover';

/**
 * The seats this phone may be handed back to without a password. The roster is the
 * server's (`GET /api/auth/saved/`), never a list the app keeps, so a sign-out, an
 * admin lock or an expiry takes a row away on the next read. A switch posts to
 * `/api/auth/saved/<id>/switch/`, whose answer carries the new seat: the api layer
 * keeps those tokens the same way it keeps the ones a password buys.
 */

interface SavedRow {
  id: string;
  username: string;
  name: string;
  avatar: string;
}

interface Props {
  onToast: (message: string) => void;
}

/** How long the switch waits before it moves the reader, in milliseconds. */
const SETTLE_MS = 400;

export default function AccountSwitch({ onToast }: Props) {
  const { me, theme, t, readSession, signOut } = useApp();
  const router = useRouter();
  const btn = useRef<React.ComponentRef<typeof View> | null>(null);
  const [at, setAt] = useState<Anchor | null>(null);
  const [rows, setRows] = useState<SavedRow[]>([]);
  const [busy, setBusy] = useState('');

  const refresh = useCallback(() => {
    api.get<{ accounts?: Record<string, unknown>[] }>('/api/auth/saved/')
      .then(page => {
        setRows((page?.accounts || [])
          .filter(row => row.is_current !== true)
          .map(row => ({
            id: String(row.id ?? ''),
            username: String(row.username || ''),
            name: String(row.name || row.username || ''),
            avatar: String(row.avatar || ''),
          })));
      })
      .catch(() => setRows([]));
  }, []);

  useEffect(() => { if (at) refresh(); }, [at, refresh]);

  const open = () => {
    if (!btn.current) return;
    btn.current.measureInWindow((x, y, w, h) => setAt({ x, y, w, h }));
  };

  const stand = async (row: SavedRow) => {
    if (busy) return;
    setBusy(row.id);
    // The mark this step leaves behind is what a switch that ends the app can be read from:
    // a phone that dies inside the move writes the first line and never the second, and the
    // problems page under Settings shows both stamps. See `noteStep` in `lib/ErrorGuard`.
    noteStep(`leaving this seat for @${row.username}`);
    // The clips the seat now losing its place had on the air are stopped before the new
    // tokens land. A switch that only swaps the tokens leaves every page the old seat walked
    // through mounted behind this one, so without this the old account's clips keep speaking
    // under the new one.
    quietAll();
    let line = '';
    try {
      await api.post(`/api/auth/saved/${row.id}/switch/`, {});
      await readSession();
      // And again once the new seat is kept. The first hush runs before the round trip, and
      // a clip the profile started drawing on the way back has taken the voice by then, so it
      // would be the one left speaking over the account that did not ask for it.
      quietAll();
      clearGraph();
      clearSaves();
      clearWallet();
      forgetShelf();
      setAt(null);
      line = `${t('switchedTo')} @${row.username}`;
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : t('switchFailed'));
      refresh();
      return;
    } finally {
      setBusy('');
    }
    // Down to one screen, which is what the site's switch does when it sends the reader to
    // its feed. The stack here would otherwise keep the old seat's pages mounted behind the
    // profile, frozen with a media decoder apiece and their own clip still wanting the
    // voice: that is the account that goes on talking all over the app after it is gone, and
    // the memory the phone dies of a few seconds later. Bringing the stack down to its first
    // page is the only move that unmounts them, and the words travel with the reader as
    // `flashed` because the page that would have shown them is one of the pages going away.
    //
    // The move waits for a beat. The sheet this ran from is a native dialog, and `setBusy`
    // above takes it down in the same commit that would take the pages under it; a dialog
    // torn away by a pop it was standing in is one of the ways a phone reports the switch as
    // the app vanishing rather than as an error. The pages leaving behind also hand their
    // decoders back on a microtask, and the feed arriving wants a dozen of them: the beat
    // between the two is what keeps the old seat's buffers out of the new shelf's.
    setTimeout(() => {
      router.dismissAll();
      router.replace({ pathname: '/feed', params: { flashed: line } });
      noteStep('stood on the new seat');
    }, SETTLE_MS);
  };

  const drop = async (row: SavedRow) => {
    setBusy(row.id);
    setRows(prev => prev.filter(r => r.id !== row.id));
    try {
      await api.del(`/api/auth/saved/${row.id}/`);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'The account could not be removed.');
      refresh();
    } finally {
      setBusy('');
    }
  };

  const add = async () => {
    setAt(null);
    // The site's "add another" leaves the current seat standing on the server and
    // sends the reader to the door: the new seat is what takes its place here.
    try { await signOut(); } catch { /* the door is open either way */ }
    clearGraph();
    clearSaves();
    clearWallet();
    forgetShelf();
    // Down to the door and back, not on top of it. A push leaves the whole old seat
    // stacked behind the login form — frozen, mounted and holding a decoder each — which
    // is the lag and the crash the reader meets on the far side of the switch. The door
    // sends a signed-in phone to the feed on its own, so this lands where push did.
    router.dismissAll();
  };

  const screen = Dimensions.get('window');
  const full = rows.length >= 3;
  // The row currently being switched into. The overlay shows immediately on tap so
  // the reader knows the click landed before the network answer arrives.
  const switching = rows.find(r => r.id === busy);

  return (
    <>
      <View ref={btn}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('switchAccount')}
          onPress={open}
          style={s.iconBtn}
          hitSlop={4}
        >
          <Icon name="users" size={20} color={theme.ink} />
        </Pressable>
      </View>

      {at && (
        <Popover anchor={at} screen={screen} width={Math.min(268, screen.width - 32)} onClose={() => setAt(null)}>
          <View style={[s.menu, { borderColor: theme.line, backgroundColor: theme.paper }]}>
            <Text allowFontScaling={false} style={[s.head, { color: theme.muted }]}>{t('switchAccountsTitle')}</Text>
            {me && (
              <View style={s.row}>
                <Avatar person={{ id: me.id, name: me.name || me.username, username: me.username, avatar: me.avatar }} size={34} />
                <Text allowFontScaling={false} numberOfLines={1} style={[s.rowName, { color: theme.ink }]}>@{me.username}</Text>
                <Text allowFontScaling={false} style={[s.tag, { color: theme.brand }]}>{t('accountActive')}</Text>
              </View>
            )}
            {rows.map(row => (
              <View key={row.id} style={s.row}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void stand(row)}
                  style={s.pick}
                  disabled={!!busy}
                >
                  <Avatar person={{ id: -1, name: row.name, username: row.username, avatar: mediaUrl(row.avatar) || undefined }} size={34} />
                  <View style={s.names}>
                    <Text allowFontScaling={false} numberOfLines={1} style={[s.rowName, { color: theme.ink }]}>@{row.username}</Text>
                    {!!row.name && row.name !== row.username && (
                      <Text allowFontScaling={false} numberOfLines={1} style={[s.sub, { color: theme.muted }]}>{row.name}</Text>
                    )}
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('removeThisAccount')}
                  onPress={() => void drop(row)}
                  style={s.drop}
                  hitSlop={6}
                >
                  <Icon name="x" size={15} color={theme.muted} />
                </Pressable>
              </View>
            ))}
            {rows.length === 0 && !full && (
              <Text allowFontScaling={false} style={[s.note, { color: theme.muted }]}>{t('noSavedAccounts')}</Text>
            )}
            {!full ? (
              <Pressable accessibilityRole="button" onPress={() => void add()} style={s.add}>
                <Icon name="plus" size={16} color={theme.ink} />
                <Text allowFontScaling={false} style={[s.addRowText, { color: theme.ink }]}>{t('addAnotherAccount')}</Text>
              </Pressable>
            ) : (
              <Text allowFontScaling={false} style={[s.note, { color: theme.muted }]}>{t('switchLimitNote')}</Text>
            )}
          </View>
        </Popover>
      )}

      {/* The switching overlay: a full-screen dark sheet with the avatar and name of
          the account being switched to, shown immediately on tap so the reader has
          confirmation the click landed before the network round-trip completes. */}
      <Modal visible={!!switching} transparent animationType="fade">
        <View style={[s.switchOverlay, { backgroundColor: 'rgba(0,0,0,0.75)' }]}>
          {switching && (
            <View style={s.switchCard}>
              <Avatar
                person={{ id: -1, name: switching.name, username: switching.username, avatar: mediaUrl(switching.avatar) || undefined }}
                size={64}
              />
              <Text allowFontScaling={false} style={s.switchName}>@{switching.username}</Text>
              <ActivityIndicator size="small" color="#FFFFFF" style={s.switchSpinner} />
              <Text allowFontScaling={false} style={s.switchHint}>{t('switching')}</Text>
            </View>
          )}
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  menu: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
    gap: 2,
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.14,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  head: { fontSize: 12, fontWeight: '800', paddingHorizontal: 6, paddingBottom: 6, paddingTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 6, borderRadius: 10 },
  pick: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  names: { flex: 1 },
  rowName: { fontSize: 13.5, fontWeight: '700', flexShrink: 1 },
  sub: { fontSize: 11.5 },
  tag: { fontSize: 11, fontWeight: '800' },
  drop: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 12, color: '#5A6470', paddingHorizontal: 6, paddingVertical: 8 },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginTop: 2,
  },
  addRowText: { fontSize: 13.5, fontWeight: '600' },
  switchOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  switchCard: { alignItems: 'center', gap: 12 },
  switchName: { fontSize: 18, fontWeight: '700', color: '#FFFFFF' },
  switchSpinner: { marginTop: 8 },
  switchHint: { fontSize: 13, color: 'rgba(255,255,255,0.7)' },
});
