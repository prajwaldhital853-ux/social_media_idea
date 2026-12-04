import { useMemo, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChatAvatar from './Avatar';
import ConfirmBar from '../ConfirmBar';
import { useApp } from '../../lib/AppContext';
import useKeyboardBand from '../../lib/useKeyboardBand';
import type { ChatPerson } from '../../lib/chat';
import { groupTransfer, showToast } from '../../lib/chatStore';

interface Props {
  /** The crowd as the info page holds it; the sheet does not read the room again. */
  members: ChatPerson[];
  roomId: string;
  meId: string;
  onClose: () => void;
}

/**
 * The hand-over sheet, door for door with `components/GroupTransferSheet.tsx`: one name
 * picked out of the crowd, then one question asked before the room changes hands.
 *
 * Only one person can be chosen, because a room with two admins is a room where nobody
 * knows who to ask. The asking is this app's own bar rather than a system dialog, and it
 * lives inside the sheet: a `Modal` sits above the host every screen asks from, so a
 * question raised from there would be hidden behind its own window.
 */
export default function ChatGroupTransferSheet({ members, roomId, meId, onClose }: Props) {
  const { t, theme } = useApp();
  const insets = useSafeAreaInsets();
  const band = useKeyboardBand();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<ChatPerson | null>(null);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);

  const needle = q.trim().toLowerCase();
  // The admin asking is never a candidate: handing the room to yourself would be a
  // question with no answer.
  const crowd = useMemo(() => members
    .filter(u => u.id !== meId)
    .filter(u => !needle || u.name.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name)), [members, meId, needle]);

  const hand = async () => {
    if (!picked || busy) return;
    setAsk(false);
    setBusy(true);
    const done = await groupTransfer(meId, roomId, picked.id);
    setBusy(false);
    if (!done) return;
    onClose();
    showToast(t('transferDone'));
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={styles.avoid}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={[styles.overlay, { paddingBottom: band.pad }]} onPress={onClose}>
          <Pressable
            accessibilityRole="menu"
            onLayout={band.onLayout}
            onPress={e => e.stopPropagation()}
            style={[styles.card, { backgroundColor: theme.paper, borderColor: theme.line }]}
          >
            <View style={[styles.head, { borderColor: theme.line }]}>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.headTitle, { color: theme.ink }]}>
                {t('transferAdmin')}
              </Text>
              <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} style={styles.close}>
                <Ionicons name="close" size={20} color={theme.ink} />
              </Pressable>
            </View>

            <View style={[styles.search, { backgroundColor: theme.surface }]}>
              <Ionicons name="search" size={15} color={theme.muted} />
              <TextInput
                value={q}
                onChangeText={setQ}
                placeholder={t('searchMembers')}
                placeholderTextColor={theme.muted}
                style={[styles.searchInput, { color: theme.ink }]}
              />
            </View>
            <Text allowFontScaling={false} style={[styles.hint, { color: theme.muted }]}>{t('transferPickOne')}</Text>

            <FlatList
              data={crowd}
              keyExtractor={p => p.id}
              style={styles.list}
              keyboardShouldPersistTaps="always"
              ListEmptyComponent={(
                <Text allowFontScaling={false} style={[styles.empty, { color: theme.muted }]}>{t('noUser')}</Text>
              )}
              renderItem={({ item }) => {
                const on = picked?.id === item.id;
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setPicked(item)}
                    style={({ pressed }) => [
                      styles.row,
                      on ? { backgroundColor: theme.brandTint } : pressed ? { backgroundColor: theme.tint } : null,
                    ]}
                  >
                    <ChatAvatar person={item} size={44} />
                    <View style={styles.meta}>
                      <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: on ? theme.brandD : theme.ink }]}>
                        {item.name}
                        {item.verified ? ' ✓' : ''}
                      </Text>
                      <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowHandle, { color: theme.muted }]}>
                        @{item.username}
                      </Text>
                    </View>
                    {/* `.group-tick`: the mark sits in the row even when the name is long. */}
                    <View style={[styles.tick, on ? { borderColor: theme.brand } : null]}>
                      {on && <Ionicons name="checkmark" size={14} color={theme.brand} />}
                    </View>
                  </Pressable>
                );
              }}
            />

            <View style={[styles.bar, { borderTopColor: theme.line }]}>
              <View style={styles.chosen}>
                {picked ? (
                  <View style={[styles.chip, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                    <ChatAvatar person={picked} size={26} />
                    <Text allowFontScaling={false} numberOfLines={1} style={[styles.chipText, { color: theme.ink }]}>
                      {picked.name}
                    </Text>
                  </View>
                ) : (
                  <Text allowFontScaling={false} numberOfLines={2} style={[styles.chosenEmpty, { color: theme.muted }]}>
                    {t('transferPickOne')}
                  </Text>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={!picked || busy}
                onPress={() => setAsk(true)}
                style={({ pressed }) => [
                  styles.go, { backgroundColor: theme.brand },
                  (!picked || busy) && styles.off, pressed && { transform: [{ scale: 0.97 }] },
                ]}
              >
                {busy
                  ? <ActivityIndicator size="small" color="#FFFFFF" />
                  : <Text allowFontScaling={false} style={styles.goText}>{t('transferTo')}</Text>}
              </Pressable>
            </View>
            {/* The bar answers above the phone's own edge, and the card's foot strip gives
                its height back while the keys are up so the two do not lift twice. */}
            <View style={{ height: band.keyboard ? 0 : Math.max(0, insets.bottom - 12) }} />

            {!!ask && (
              <ConfirmBar
                text={t('transferAsk')}
                floor={Math.max(12, insets.bottom + 12)}
                onCancel={() => setAsk(false)}
                onYes={() => void hand()}
              />
            )}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  avoid: { flex: 1 },
  overlay: { flex: 1, backgroundColor: 'rgba(91,112,131,0.4)', alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '92%',
    maxWidth: 460,
    maxHeight: '84%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headTitle: { fontSize: 16, fontWeight: '700', flex: 1 },
  close: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    marginHorizontal: 14,
    marginTop: 12,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  hint: { paddingHorizontal: 16, paddingTop: 8, fontSize: 12.5 },
  list: { flexGrow: 0, minHeight: 160, paddingHorizontal: 8, paddingTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  rowName: { fontSize: 14, fontWeight: '700' },
  rowHandle: { fontSize: 12 },
  tick: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    borderColor: 'transparent',
  },
  empty: { textAlign: 'center', paddingVertical: 28, fontSize: 13 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  chosen: { flex: 1, minWidth: 0 },
  chosenEmpty: { fontSize: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 9,
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  chipText: { fontSize: 12, fontWeight: '700', maxWidth: 130 },
  go: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 9999, minWidth: 96, alignItems: 'center', flexShrink: 0 },
  goText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  off: { opacity: 0.45 },
});
