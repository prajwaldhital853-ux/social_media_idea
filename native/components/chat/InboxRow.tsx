import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ChatAvatar from './Avatar';
import ChatGroupAvatar from './GroupAvatar';
import { useApp } from '../../lib/AppContext';
import { ago, BADGE_TICK_READ, ON_BRAND } from '../../lib/chat';
import type { InboxRow } from '../../lib/chatStore';

interface Props {
  row: InboxRow;
  active?: boolean;
  /** A pair opens on its member's handle; a room has no handle, so it is handed its number. */
  onOpen: (username: string) => void;
  onOpenRoom?: (roomId: string) => void;
  onDelete: () => void;
}

/**
 * One inbox thread, drawn from the site's `.inbox-row`: the same 52px face, the
 * same "You:" prefix, the same tick that turns red once the words are read. The
 * ⋮ sits beside the row rather than inside it, because it is the thread's own
 * action and not part of the button that opens it.
 */
export default function ChatInboxRow({ row, active, onOpen, onOpenRoom, onDelete }: Props) {
  const { t, lang, me, theme } = useApp();
  const [menu, setMenu] = useState(false);
  const last = row.last;
  const group = row.group;
  const person = row.person;
  const mine = String(me?.id || '');
  // One stamp on a row cannot speak for the dozen people who may have seen it, so a
  // room's row keeps the tick off, exactly as the site's does.
  const receipt = last && !group && last.from === mine
    ? last.status || (last.read ? 'read' : 'delivered')
    : null;
  // Who said the last word of a room. The row carries the server's own title for them,
  // because a crowd's row has no single member to fall back on.
  const speaker = group && last && last.from !== mine ? (last.senderName || '') : '';
  const unread = row.unread > 0;

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        onPress={() => { if (group) onOpenRoom?.(group.id); else if (person) onOpen(person.username); }}
        style={({ pressed }) => [
          styles.row,
          active ? { backgroundColor: theme.brandTint } : pressed ? { backgroundColor: theme.tint } : null,
        ]}
      >
        {group
          ? <ChatGroupAvatar group={group} size={52} />
          : !!person && <ChatAvatar person={person} size={52} />}
        <View style={styles.main}>
          <View style={styles.top}>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.name, { color: theme.ink }]}>
              {group ? group.name : `${person?.name || ''}${person?.verified ? ' ✓' : ''}`}
            </Text>
            {!!last && (
              <Text
                allowFontScaling={false}
                style={[styles.time, { color: unread ? theme.brand : theme.muted }, unread && styles.strong]}
              >
                {ago(last.ts, lang)}
              </Text>
            )}
          </View>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            style={[
              styles.preview,
              { color: unread ? theme.ink : last ? theme.muted : theme.brand },
              unread && styles.strong,
              !last && styles.hint,
            ]}
          >
            {last
              ? last.deleted
                ? t('messageDeleted')
                // A card is one line deep, and a line break inside a phone's Text is a
                // wall the rest of the preview runs into: the words are folded back into
                // one sentence rather than cut short at the first return.
                : `${speaker ? `${speaker}: ` : last.from === mine ? `${t('you')}: ` : ''}${last.text.replace(/\s*\n\s*/g, ' ')}`
              : group ? t('groupEmpty') : t('mutualHint')}
            {!!receipt && (
              <Text
                allowFontScaling={false}
                style={[styles.tick, { color: receipt === 'read' ? BADGE_TICK_READ : theme.muted }]}
              >
                {receipt === 'sent' ? '✓' : '✓✓'}
              </Text>
            )}
          </Text>
        </View>
        {row.unread > 0 && (
          <View style={[styles.badge, { backgroundColor: theme.brand }]}>
            <Text allowFontScaling={false} style={styles.badgeText}>{row.unread}</Text>
          </View>
        )}
      </Pressable>
      {/* A row's own ⋮ takes it out of this column. For a room that is the reader's copy
          only: the crowd keeps theirs, and a word said inside brings the row back. */}
      {!row.suggested && (!!group || !!person) && (
        <View style={styles.menuWrap}>
          <Pressable
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('delChat')}
            onPress={() => setMenu(v => !v)}
            style={styles.menuBtn}
          >
            <Ionicons name="ellipsis-horizontal" size={17} color={theme.muted} />
          </Pressable>
          {menu && (
            <View style={[styles.menu, { backgroundColor: theme.paper, borderColor: theme.line }]}>
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: theme.tint }]}
                onPress={() => { setMenu(false); onDelete(); }}
              >
                <Text allowFontScaling={false} style={[styles.menuText, { color: theme.brand }]}>{t('delChat')}</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingLeft: 16,
    // The ⋮ lives on top of the row, so the preview never runs under it.
    paddingRight: 44,
  },
  main: { flex: 1, minWidth: 0, gap: 3 },
  top: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  name: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  time: { fontSize: 12, flexShrink: 0 },
  preview: { fontSize: 13 },
  strong: { fontWeight: '700' },
  hint: { fontStyle: 'italic' },
  tick: { fontSize: 12, letterSpacing: -2, marginLeft: 5 },
  badge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  badgeText: { color: ON_BRAND, fontSize: 11, fontWeight: '800' },
  menuWrap: { position: 'absolute', right: 8, top: 0, bottom: 0, justifyContent: 'center', zIndex: 21 },
  menuBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  menu: {
    position: 'absolute',
    right: 0,
    top: 30,
    minWidth: 170,
    padding: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  menuItem: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 7 },
  menuText: { fontSize: 13, fontWeight: '600' },
});
