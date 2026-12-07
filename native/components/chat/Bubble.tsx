import { memo, useRef } from 'react';
import {
  Animated, Easing, Linking, PanResponder, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import ChatAvatar from './Avatar';
import ChatShareCard from './ShareCard';
import { ReactionArt } from '../Icon';
import { useApp } from '../../lib/AppContext';
import {
  ago, appPath, linkOf, mixOf, shareTarget, textParts, TICK_READ,
  type ChatMsg, type ChatPerson,
} from '../../lib/chat';
import type { ReactionKind } from '../../lib/feed';

/** The RN stand-in for `getBoundingClientRect()`, which is what the menu is placed from. */
export type Measurable = {
  measure: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void;
};

interface Props {
  row: ChatMsg;
  meId: string;
  /** The member on the far side of a pair. A room answers with `face` instead. */
  other: ChatPerson;
  /** This room's own shape: the sender's card, and the door that names who reacted. */
  isRoom?: boolean;
  face?: ChatPerson | null;
  onReply: (row: ChatMsg) => void;
  onMenu: (row: ChatMsg, node: Measurable | null) => void;
  onReact: (row: ChatMsg, kind: ReactionKind) => void;
  /** Somebody else's face was tapped: the room answers with the crowd that left it. */
  onWho?: (row: ChatMsg) => void;
  /** The tick was tapped: the room answers with who has passed the line and who has not. */
  onReads?: (row: ChatMsg) => void;
}

/**
 * One bubble, with the thumb's own shortcuts attached: a sideways drag replies to it,
 * a hold on the words opens its menu, and the faces people left under it answer a tap
 * back. All three are the site's gestures, and none of them is the other: a drag that
 * turns vertical gives up at once, since a scroll must not shove a message sideways on
 * its way past.
 *
 * Held against `memo`, because a thread re-draws on every beat of the store and a bubble
 * whose row was not touched has nothing new to paint. Without it, the face a reader taps
 * waits on twenty-odd pan responders being rebuilt, which is what makes a reaction feel
 * slow to land rather than instant.
 */
function ChatBubble({ row, meId, other, isRoom, face, onReply, onMenu, onReact, onWho, onReads }: Props) {
  const { theme, lang, t } = useApp();
  const router = useRouter();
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
      // Eight pixels is well inside what a thumb does while it rests on a bubble to be
      // held, and the claim cancelled the hold it was sitting under; sixteen is a drag
      // and a release still needs twenty-eight to mean a reply.
      onMoveShouldSetPanResponderCapture: (_e, g) =>
        Math.abs(g.dx) > 16 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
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

  // A room's face is whoever said the word, not the person on the far side of a pair;
  // a room has no far side. The seat's own bubble keeps its right margin either way.
  const speaker = isRoom ? (face || null) : other;
  // A pair's tick is the one reader's stamp. A room cannot carry that on a column, so the
  // mark it shows is only ever "the line left you" -- and the tap behind it is the door to
  // the crowd's own answer, which is the thing a sender of nine actually wants to know.
  const receipt = mine ? row.status || (row.read ? 'read' : 'delivered') : null;
  const tickColor = receipt === 'read' ? TICK_READ : (mine ? 'rgba(255,255,255,0.62)' : theme.muted);
  const link = row.deleted ? null : linkOf(row.text);
  const shared = link ? shareTarget(link) : null;
  // A link to one of our own pages has a screen drawn for it in the app already, so it
  // goes there instead of a browser tab. A stranger's link still opens the browser.
  const openLink = (url: string) => {
    const inside = appPath(url);
    if (inside) router.push(inside as never);
    else void Linking.openURL(url);
  };
  const on = mine ? '#FFFFFF' : theme.ink;
  const chips = row.deleted ? [] : mixOf(row.reactions);
  // One face answers a line and the reader's own face answers next to it; the rest of the
  // mix rides behind the `+N`, which opens the crowd. Only a room folds, because only a
  // room's `+N` has anything to open -- a pair that hid a second face would lose it.
  const head = chips[0];
  const held = row.mine ? chips.find(chip => chip.kind === row.mine) : undefined;
  const shown = onWho && chips.length > 1 && head
    ? (held && held.kind !== head.kind ? [head, held] : [head])
    : chips;
  const folded = chips.length - shown.length;
  const sender = row.senderName || (speaker && speaker.id !== meId ? speaker.name : '');

  return (
    <View style={styles.row}>
      {!mine && !!speaker && <View style={styles.face}><ChatAvatar person={speaker} size={28} /></View>}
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
              <Ionicons name="chevron-back" size={14} color={theme.muted} />
            </Pressable>
          </View>
        )}
          {/* The whole bubble is the hold, the way the comment row's Like is: anywhere
              inside the message answers, and the padding means a thumb that lands beside
              the words counts too. Three hundred milliseconds is shorter than the site's
              400 because the target here is a sentence rather than a small button, and a
              reader holds a sentence more warily than a face they can see. The retention
              band is the room a resting thumb takes. The words carry no gesture of their
              own: a press that began on a glyph used to end the moment the thumb slid off
              the end of a short sentence. */}
          <Pressable
            delayLongPress={300}
            disabled={row.deleted}
            onLongPress={() => onMenu(row, mark.current)}
            pressRetentionOffset={{ top: 30, bottom: 30, left: 30, right: 30 }}
            style={[
              styles.bubble,
              mine
                ? { backgroundColor: theme.brand, borderBottomRightRadius: 4 }
                : { backgroundColor: theme.paper, borderBottomLeftRadius: 4 },
            ]}
          >
            {/* `.chat-sender`, inside the card rather than over it: in a crowd the name is
                the only thing that tells two rows of words apart, and it is held a step
                under the sentence's own size so who spoke does not compete with what was
                said. A pair needs no signature: the side the words sit on already says it. */}
            {isRoom && !mine && !!sender && (
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.sender, { color: theme.ink }]}>
                {sender}
              </Text>
            )}
            {row.reply && (
              <View style={[styles.quote, { backgroundColor: mine ? 'rgba(255,255,255,0.18)' : theme.tint }]}>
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
                          onPress={() => openLink(part.part)}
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
              {receipt && (isRoom && onReads
                ? (
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('whoRead')}
                    onPress={() => onReads(row)}
                    style={styles.tickBtn}
                  >
                    <Text allowFontScaling={false} style={[styles.tick, { color: tickColor }]}>
                      {receipt === 'sent' ? '✓' : '✓✓'}
                    </Text>
                  </Pressable>
                )
                : (
                  <Text allowFontScaling={false} style={[styles.tick, { color: tickColor }]}>
                    {receipt === 'sent' ? '✓' : '✓✓'}
                  </Text>
                ))}
            </View>
          </Pressable>
        {!!chips.length && (
          <View style={styles.reactions}>
            {shown.map(chip => {
              // Only the seat that left the face may take it back off. The chip wears the
              // same plain face the comment row does: whose reaction it was is not a thing
              // the reader needs to see, and a ring around the emoji only hides the emoji.
              // Inside a room the chip has a second answer: a face somebody else lifted is
              // the door to the crowd that lifted it, so it opens the list rather than doing
              // nothing at all.
              const own = row.mine === chip.kind;
              const who = !own && !!isRoom;
              return (
                <Pressable
                  key={chip.kind}
                  accessibilityRole="button"
                  accessibilityLabel={t(own ? chip.kind : 'reactorsTitle')}
                  disabled={!own && !who}
                  onPress={() => { if (own) onReact(row, chip.kind); else if (who) onWho?.(row); }}
                  style={[
                    styles.chip,
                    { borderColor: who ? theme.brandRing : theme.line, backgroundColor: theme.paper },
                  ]}
                >
                  <ReactionArt kind={chip.kind} size={17} />
                  {chip.n > 1 && (
                    <Text allowFontScaling={false} style={[styles.chipCount, { color: theme.muted }]}>
                      {chip.n}
                    </Text>
                  )}
                </Pressable>
              );
            })}
            {folded > 0 && !!onWho && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('allReactions')}
                onPress={() => onWho(row)}
                style={[styles.chip, styles.more, { borderColor: theme.brandRing, backgroundColor: theme.paper }]}
              >
                <Text allowFontScaling={false} style={[styles.chipCount, { color: theme.muted }]}>
                  +{folded}
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </Animated.View>
    </View>
  );
}

export default memo(ChatBubble);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, marginBottom: 6 },
  face: { flexShrink: 0 },
  // `.chat-sender`: the name over a word said in a crowd, small and quiet so the
  // sentence under it stays the thing being read.
  sender: { fontSize: 11.5, fontWeight: '700', paddingLeft: 2 },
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
  quote: { marginBottom: 6, paddingVertical: 5, paddingHorizontal: 9, borderRadius: 8 },
  quoteName: { fontSize: 11.5, fontWeight: '700' },
  quoteText: { fontSize: 12, opacity: 0.9 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 5, marginTop: 3, opacity: 0.75 },
  edited: { fontSize: 10.5, opacity: 0.8 },
  tick: { fontSize: 11, letterSpacing: -2 },
  // The mark's own hold: a thumb that aims at the tick gets the crowd, not the menu.
  tickBtn: { paddingHorizontal: 3, marginHorizontal: -3, justifyContent: 'center' },
  // `.chat-reactions`: the faces people left, hanging off the bubble's own edge.
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginTop: 1 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 3,
    paddingVertical: 2, paddingLeft: 2, paddingRight: 6,
    borderWidth: 1, borderRadius: 9999,
  },
  chipCount: { fontSize: 10.5, fontWeight: '700', lineHeight: 12 },
  // `.chat-reaction.more`: the folded faces count themselves here rather than wearing a
  // reaction, so the chip carries no emoji and needs its own air around the number.
  more: { paddingLeft: 7, paddingRight: 7, justifyContent: 'center' },
});
