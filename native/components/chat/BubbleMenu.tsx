import { useEffect, useRef } from 'react';
import { Animated, BackHandler, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../../lib/AppContext';
import { ReactionArt } from '../Icon';
import { EDIT_MS, MENU_W, type ChatMsg } from '../../lib/chat';
import { REACTIONS, type ReactionKind } from '../../lib/feed';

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
  onReact: (kind: ReactionKind) => void;
}

// One row of the site's `.post-menu`: 10px of padding above and below 13px of text.
const ITEM_H = 38;
// The picker's own band: 2px over the faces, 7 under them, the hairline and its 4px gap.
const REACT_H = 44;

/**
 * The bubble's own menu. The site portals it onto the body and measures it against
 * the viewport, because a menu hung inside the thread's scroller lengthens the list
 * it sits in. The app has no body to portal into, so the same numbers are used to
 * place a transparent layer over the screen, and the menu flips above its mark when
 * there is no room under it.
 *
 * The five faces sit at its head rather than in a second popover: what a reader wants
 * before "Copy" is what they think of the sentence, and one sheet answers the hold.
 */
export default function ChatBubbleMenu({
  row, meId, box, screen, onClose, onReply, onCopy, onEdit, onRetract, onReact,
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

  const height = items.length * ITEM_H + 10 + (row.deleted ? 0 : REACT_H);
  const left = Math.max(8, Math.min(box.x, screen.width - MENU_W - 8));
  const below = box.bottom + 6;
  const top = below + height <= screen.height - 8
    ? below
    : Math.max(8, Math.min(box.top - height - 6, screen.height - height - 8));

  // The site's menu is a layer on the page, so opening it never disturbs the caret. This
  // one used to be a `Modal`, and on Android a Modal is a window of its own: it takes the
  // keyboard down the moment it appears, so a reader answering a message had to raise the
  // keys again before the next word. The screen's own top layer answers the hold instead,
  // and the keys stay exactly where they were put.
  //
  // The box arrives the way the comment tray does: it rises the last few points and opens
  // from three quarters of its own size, and the faces come in one behind the next.
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(rise, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [rise]);
  // The layer is in the view tree rather than a dialog window, so nothing hands the back
  // key over for free. This is the way out the site's Escape handler gives the same menu.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  return (
    <View pointerEvents="box-none" style={styles.layer}>
      <Pressable style={styles.shade} onPress={onClose} accessibilityLabel="Close" />
      <Animated.View
        style={[
          styles.menu,
          {
            left,
            top,
            width: MENU_W,
            backgroundColor: theme.paper,
            borderColor: theme.line,
            opacity: rise,
            transform: [
              { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
              { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
            ],
          },
        ]}
      >
        <Pressable accessibilityRole="menu" onPress={e => e.stopPropagation()}>
          {!row.deleted && (
            <View style={[styles.react, { borderBottomColor: theme.line }]}>
              {REACTIONS.map((r, i) => (
                <MenuFace
                  key={r.kind}
                  index={i}
                  kind={r.kind}
                  mine={row.mine === r.kind}
                  onPick={() => { onClose(); onReact(r.kind); }}
                />
              ))}
            </View>
          )}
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
      </Animated.View>
    </View>
  );
}

/**
 * One face of the picker. It arrives the way the comment tray's faces do, a few
 * milliseconds behind the one to its left, and a reaction the reader already left rests
 * lifted rather than ringed: the ring only ever covered the emoji it was there to show.
 * The lift is the site's own `.chat-menu-react button:hover` transform.
 */
function MenuFace({
  kind, index, mine, onPick,
}: {
  kind: ReactionKind;
  index: number;
  mine: boolean;
  onPick: () => void;
}) {
  const { t } = useApp();
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(rise, {
        toValue: 1,
        duration: 320,
        easing: Easing.bezier(0.2, 0.8, 0.3, 1.3),
        useNativeDriver: true,
      }).start();
    }, index * 35);
    return () => clearTimeout(timer);
  }, [index, rise]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(kind)}
      accessibilityState={{ selected: mine }}
      onPress={onPick}
      style={({ pressed }) => [styles.face, pressed ? { opacity: 0.7 } : null]}
    >
      <Animated.View
        style={{
          opacity: rise,
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [12, mine ? -3 : 0] }) },
            { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.5, mine ? 1.12 : 1] }) },
          ],
        }}
      >
        <ReactionArt kind={kind} size={24} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The thread's own top layer: the same full-window surface the `Modal` used to get,
  // painted inside the screen so the phone has no reason to take the keys down.
  layer: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  shade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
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
  // `.chat-menu-react`: the picker at the head of the sheet, not a popover of its own.
  react: {
    flexDirection: 'row', justifyContent: 'space-between', gap: 2,
    paddingTop: 2, paddingBottom: 7, marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  face: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
