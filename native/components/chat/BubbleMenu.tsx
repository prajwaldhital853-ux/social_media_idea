import { Modal, Pressable, StyleSheet, Text } from 'react-native';
import { useApp } from '../../lib/AppContext';
import { EDIT_MS, MENU_W, type ChatMsg } from '../../lib/chat';

interface Props {
  row: ChatMsg;
  meId: string;
  /** The mark's own corner, read through `measure()` when the menu was asked for. */
  box: { x: number; y: number; bottom: number; top: number };
  screen: { width: number; height: number };
  onClose: () => void;
  onReply: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onRetract: () => void;
}

// One row of the site's `.post-menu`: 10px of padding above and below 13px of text.
const ITEM_H = 38;

/**
 * The bubble's own menu. The site portals it onto the body and measures it against
 * the viewport, because a menu hung inside the thread's scroller lengthens the list
 * it sits in. The app has no body to portal into, so the same numbers are used to
 * place a transparent layer over the screen, and the menu flips above its mark when
 * there is no room under it.
 */
export default function ChatBubbleMenu({
  row, meId, box, screen, onClose, onReply, onCopy, onEdit, onRetract,
}: Props) {
  const { t, theme } = useApp();
  const own = row.from === meId;
  const items: { key: string; label: string; danger?: boolean; run: () => void }[] = [
    { key: 'reply', label: t('reply'), run: onReply },
  ];
  if (!row.deleted) items.push({ key: 'copy', label: t('copyMessage'), run: onCopy });
  // The server owns the 20-minute window; the menu only hides a door it would refuse.
  if (own && !row.deleted && Date.now() - row.ts < EDIT_MS) {
    items.push({ key: 'edit', label: t('edit'), run: onEdit });
  }
  if (own && !row.deleted) items.push({ key: 'delete', label: t('deleteMessage'), danger: true, run: onRetract });

  const height = items.length * ITEM_H + 10;
  const left = Math.max(8, Math.min(box.x, screen.width - MENU_W - 8));
  const below = box.bottom + 6;
  const top = below + height <= screen.height - 8
    ? below
    : Math.max(8, Math.min(box.top - height - 6, screen.height - height - 8));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.layer} onPress={onClose}>
        <Pressable
          accessibilityRole="menu"
          onPress={e => e.stopPropagation()}
          style={[
            styles.menu,
            { left, top, width: MENU_W, backgroundColor: theme.paper, borderColor: theme.line },
          ]}
        >
          {items.map(item => (
            <Pressable
              key={item.key}
              accessibilityRole="menuitem"
              onPress={() => { onClose(); item.run(); }}
              style={({ pressed }) => [styles.item, pressed && { backgroundColor: theme.tint }]}
            >
              <Text
                allowFontScaling={false}
                numberOfLines={1}
                style={[styles.itemText, { color: item.danger ? theme.brand : theme.ink }]}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  layer: { flex: 1 },
  menu: {
    position: 'absolute',
    padding: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 9,
  },
  item: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 7 },
  itemText: { fontSize: 13 },
});
