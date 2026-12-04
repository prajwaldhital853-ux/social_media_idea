import { useEffect, useState } from 'react';
import {
  ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ChatAvatar from './Avatar';
import { useApp } from '../../lib/AppContext';
import useKeyboardBand from '../../lib/useKeyboardBand';
import { ON_BRAND } from '../../lib/chat';
import { searchPeople } from '../../lib/chatStore';
import type { ChatPerson } from '../../lib/chat';

interface Props {
  exclude?: string[];
  onSelect: (person: ChatPerson) => void;
  onClose: () => void;
  /**
   * The right-hand door of the same section, the site's `.people-group-btn`: the sheet
   * that adds people to a chat is where a crowd is asked for, so opening a room lives
   * beside it rather than behind a second icon the reader has to go and find.
   */
  onGroup?: () => void;
}

/**
 * The door the site opens with its pencil: a search box and a name list, so a
 * chat can start with somebody the inbox has never seen. The site filters a
 * directory it already holds in its cache; this one asks the same `/api/users/`
 * door the search page uses, a beat after the typing stops.
 */
export default function ChatPeopleSheet({ exclude = [], onSelect, onClose, onGroup }: Props) {
  const { t, theme } = useApp();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [busy, setBusy] = useState(true);
  // The keys are only ever a question of how much of the sheet they took, so the card
  // measures its own bottom edge and the overlay pays for exactly that much.
  const band = useKeyboardBand();

  useEffect(() => {
    let live = true;
    setBusy(true);
    const id = setTimeout(() => {
      void searchPeople(q.trim()).then(rows => {
        if (!live) return;
        setPeople(rows.filter(p => !exclude.includes(p.id)));
        setBusy(false);
      });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={[styles.overlay, { paddingBottom: band.pad }]} onPress={onClose}>
        <Pressable
          accessibilityRole="menu"
          onLayout={band.onLayout}
          onPress={e => e.stopPropagation()}
          style={[styles.card, { backgroundColor: theme.paper, borderColor: theme.line }]}
        >
          <View style={[styles.head, { borderColor: theme.line }]}>
            <Text allowFontScaling={false} style={[styles.headTitle, { color: theme.ink }]}>{t('newMessage')}</Text>
            {/* `.people-group-btn`: a labelled pill in the brand colour, not an icon a
                reader has to recognise. A crowd is asked for where people are already
                being picked, so the door stands in this header rather than behind a
                second pencil somewhere else on the page. */}
            {!!onGroup && (
              <Pressable
                accessibilityRole="button"
                onPress={onGroup}
                style={({ pressed }) => [
                  styles.groupBtn, { backgroundColor: theme.brand },
                  pressed && { backgroundColor: theme.brandD, transform: [{ scale: 0.97 }] },
                ]}
              >
                <Ionicons name="people" size={15} color={ON_BRAND} />
                <Text allowFontScaling={false} numberOfLines={1} style={styles.groupText}>{t('createGroup')}</Text>
              </Pressable>
            )}
            <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} style={styles.close}>
              <Ionicons name="close" size={20} color={theme.ink} />
            </Pressable>
          </View>
          <View style={[styles.search, { backgroundColor: theme.surface }]}>
            <Ionicons name="search" size={15} color={theme.muted} />
            <TextInput
              value={q}
              onChangeText={setQ}
              placeholder={t('searchPeople')}
              placeholderTextColor={theme.muted}
              style={[styles.searchInput, { color: theme.ink }]}
            />
          </View>
          <FlatList
            data={people}
            keyExtractor={p => p.id}
            style={styles.list}
            // The field keeps the seat while a name is being tapped: a list that takes the
            // touch puts the keys down, and the reader lifts them again for the next name.
            keyboardShouldPersistTaps="always"
            ListEmptyComponent={(
              <Text allowFontScaling={false} style={[styles.empty, { color: theme.muted }]}>
                {busy ? '' : t('noUser')}
              </Text>
            )}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => onSelect(item)}
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.tint }]}
              >
                <ChatAvatar person={item} size={44} />
                <View style={styles.meta}>
                  <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: theme.ink }]}>
                    {item.name}
                    {item.verified ? ' ✓' : ''}
                  </Text>
                  <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowHandle, { color: theme.muted }]}>
                    @{item.username}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={theme.muted} />
              </Pressable>
            )}
          />
          {busy && <ActivityIndicator style={styles.busy} color={theme.brand} />}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(91,112,131,0.4)', alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '90%',
    maxWidth: 440,
    maxHeight: '78%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // A narrow phone gives the door its own line instead of eating the title or the label.
    flexWrap: 'wrap',
    rowGap: 8,
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headTitle: { fontSize: 16, fontWeight: '700', flex: 1 },
  // The label is the point of the door, so the head gives it a line of its own rather
  // than truncating it against the close mark.
  groupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 9999,
    flexShrink: 0,
  },
  groupText: { color: ON_BRAND, fontSize: 12.5, fontWeight: '800' },
  close: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  list: { maxHeight: 380, paddingHorizontal: 8, paddingTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  rowName: { fontSize: 14, fontWeight: '700' },
  rowHandle: { fontSize: 12 },
  empty: { textAlign: 'center', paddingVertical: 28, fontSize: 13 },
  busy: { paddingVertical: 8 },
});
