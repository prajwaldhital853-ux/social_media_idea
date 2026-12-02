import { useRef } from 'react';
import {
  Animated, Easing, Linking, PanResponder, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ChatAvatar from './Avatar';
import ChatShareCard from './ShareCard';
import { useApp } from '../../lib/AppContext';
import {
  ago, linkOf, shareTarget, textParts, TICK_READ,
  type ChatMsg, type ChatPerson,
} from '../../lib/chat';

/** The RN stand-in for `getBoundingClientRect()`, which is what the menu is placed from. */
export type Measurable = {
  measure: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void;
};

interface Props {
  row: ChatMsg;
  meId: string;
  other: ChatPerson;
  onReply: (row: ChatMsg) => void;
  onMenu: (row: ChatMsg, node: Measurable | null) => void;
}

/**
 * One bubble, with the thumb's own shortcut attached: a sideways drag replies to it,
 * the same gesture the site reads. A drag that turns vertical gives it up at once,
 * because a scroll must not shove a message sideways on its way past.
 */
export default function ChatBubble({ row, meId, other, onReply, onMenu }: Props) {
  const { theme, lang, t } = useApp();
  const mine = row.from === meId;
  const shift = useRef(new Animated.Value(0)).current;
  const mark = useRef<View | null>(null);
  const moved = useRef({ dx: 0, dy: 0 });

  const settle = () => {
    Animated.timing(shift, {
      toValue: 0,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  };

  const pan = useRef(
    PanResponder.create({
      // Only a sideways drag claims the bubble, so a tap and a scroll stay themselves.
      onMoveShouldSetPanResponderCapture: (_e, g) =>
        Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => { moved.current = { dx: 0, dy: 0 }; },
      onPanResponderMove: (_e, g) => {
        if (Math.abs(g.dy) > Math.abs(g.dx) + 8) { settle(); return; }
        moved.current = { dx: g.dx, dy: g.dy };
        shift.setValue(Math.max(-40, Math.min(40, g.dx)));
      },
      onPanResponderRelease: () => {
        const { dx, dy } = moved.current;
        settle();
        // A thumb's width replies, which is the whole point of the gesture.
        if (Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy) * 1.5 && !row.deleted) onReply(row);
      },
      onPanResponderTerminate: settle,
    }),
  ).current;

  const receipt = mine ? row.status || (row.read ? 'read' : 'delivered') : null;
  const link = row.deleted ? null : linkOf(row.text);
  const shared = link ? shareTarget(link) : null;
  const on = mine ? '#FFFFFF' : theme.ink;

  return (
    <View style={styles.row}>
      {!mine && <View style={styles.face}><ChatAvatar person={other} size={28} /></View>}
      <Animated.View
        style={[styles.side, mine ? styles.sideMine : styles.sideTheirs, { transform: [{ translateX: shift }] }]}
        {...pan.panHandlers}
      >
        {!row.deleted && (
          <View ref={mark} style={styles.markWrap}>
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t('messageOptions')}
              onPress={() => onMenu(row, mark.current)}
              style={styles.markBtn}
            >
              <Ionicons name="chevron-forward" size={12} color={theme.muted} />
            </Pressable>
          </View>
        )}
        <View
          style={[
            styles.bubble,
            mine
              ? { backgroundColor: theme.brand, borderBottomRightRadius: 4 }
              : { backgroundColor: theme.paper, borderBottomLeftRadius: 4 },
          ]}
        >
          {row.reply && (
            <View style={[styles.quote, { borderLeftColor: theme.brand, backgroundColor: mine ? 'rgba(255,255,255,0.18)' : theme.tint }]}>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.quoteName, { color: on }]}>
                {row.reply.from === meId ? t('you') : row.reply.name}
              </Text>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.quoteText, { color: on }]}>
                {row.reply.deleted ? t('messageDeleted') : row.reply.text}
              </Text>
            </View>
          )}
          {row.deleted
            ? (
              <Text allowFontScaling={false} style={[styles.text, { color: mine ? '#FFFFFF' : theme.muted }]}>
                {t('messageDeleted')}
              </Text>
            )
            : (
              <Text allowFontScaling={false} style={[styles.text, { color: on }]}>
                {textParts(row.text).map((part, i) => (
                  part.url
                    ? (
                      <Text
                        key={i}
                        style={{ textDecorationLine: 'underline', color: mine ? '#FFFFFF' : theme.brand }}
                        onPress={() => void Linking.openURL(part.part)}
                      >
                        {part.part.replace(/^https?:\/\//, '')}
                      </Text>
                    )
                    : <Text key={i}>{part.part}</Text>
                ))}
              </Text>
            )}
          {shared && <ChatShareCard target={shared} mine={mine} />}
          <View style={styles.meta}>
            {!!row.edited && <Text allowFontScaling={false} style={[styles.edited, { color: on }]}>{t('edited')}</Text>}
            <Text allowFontScaling={false} style={{ color: on, fontSize: 10.5 }}>{ago(row.ts, lang)}</Text>
            {receipt && (
              <Text
                allowFontScaling={false}
                style={[styles.tick, {
                  color: receipt === 'read' ? TICK_READ : (mine ? 'rgba(255,255,255,0.62)' : theme.muted),
                }]}
              >
                {receipt === 'sent' ? '✓' : '✓✓'}
              </Text>
            )}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, marginBottom: 6 },
  face: { flexShrink: 0 },
  // The site's phone column, and the bubble takes all of it it needs.
  side: { maxWidth: '78%', minWidth: 0, gap: 2 },
  sideMine: { alignItems: 'flex-end', marginLeft: 'auto' },
  sideTheirs: { alignItems: 'flex-start' },
  markWrap: { width: 28, height: 16, alignItems: 'center', justifyContent: 'center', opacity: 0.5 },
  markBtn: { width: 28, height: 16, alignItems: 'center', justifyContent: 'center' },
  bubble: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 6,
    borderRadius: 16,
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  text: { fontSize: 14, lineHeight: 20 },
  quote: { marginBottom: 6, paddingVertical: 5, paddingHorizontal: 9, borderRadius: 8, borderLeftWidth: 3 },
  quoteName: { fontSize: 11.5, fontWeight: '700' },
  quoteText: { fontSize: 12, opacity: 0.9 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5, marginTop: 3, opacity: 0.75 },
  edited: { fontSize: 10.5, opacity: 0.8 },
  tick: { fontSize: 11, letterSpacing: -2 },
});
