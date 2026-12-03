import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useApp } from '../lib/AppContext';
import {
  REACTIONS,
  compact,
  type ReactionKind,
} from '../lib/feed';
import Icon, { ReactionArt } from './Icon';

/**
 * The reaction control, ported from the site's ReactionButton: a tap is a like,
 * a held press raises the tray of five, and the thumb takes the punch that
 * proves the tap landed. The faces are the site's own drawn art, gradient and all,
 * because an emoji from the phone's own font reads as a different product.
 */

export { ReactionArt };

/** The three discs the trigger wears when a crowd felt more than one thing. */
export function ReactionMix({ kinds, size = 19 }: { kinds: ReactionKind[]; size?: number }) {
  const { theme } = useApp();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {kinds.slice(0, 3).map((kind, i) => (
        <View
          key={kind}
          style={{
            marginLeft: i === 0 ? 0 : -7,
            borderRadius: size / 2,
            borderWidth: 1.5,
            borderColor: theme.paper,
            backgroundColor: theme.paper,
          }}
        >
          <ReactionArt kind={kind} size={size} />
        </View>
      ))}
    </View>
  );
}

interface Props {
  kind?: ReactionKind;
  count: number;
  mix?: ReactionKind[];
  showMix?: boolean;
  likeOnly?: boolean;
  small?: boolean;
  emptyLabel?: string;
  /** The dark viewer paints white ink over the picture, the way the media page does. */
  onDark?: boolean;
  /**
   * The reel shelf's disc: the same verb in the shape the rail gives it, with the
   * count hanging underneath rather than beside it, and the tray the shelf wears.
   */
  rail?: boolean;
  /** False while the reader has no seat: a tap then asks for one. */
  signedIn: boolean;
  /**
   * The sentence for a row that is suspended. The control stays where it always was,
   * goes quiet, and answers a touch with the line instead of a write the server has
   * already refused, which is what the site's `f-off` + toast pair does.
   */
  lock?: { msg: string } | null;
  /** Where the lock's sentence is spoken. */
  onToast?: (message: string) => void;
  /**
   * The hold that raised the tray. A sheet with a compose field behind it wants the
   * notice: the tray is a window of its own on Android, so the keys go down under it,
   * and only the sheet knows whose seat to give them back to.
   */
  onHold?: () => void;
  /**
   * The tray going away, however it went: the sheet that lent it the hold answers for
   * the keys the tray stood on, and it needs to hear about the way out the reader did
   * not take.
   */
  onTrayClose?: () => void;
  onReact: (kind: ReactionKind) => void;
  onNeedSignIn: () => void;
}

const TRAY_ITEM = 51;
const TRAY_GAP = 2;
/** The tray's own height: 9+7+2 of padding and border, the 40px face, its 13px label. */
const TRAY_HEIGHT = 74;

// Memoised: renders inside every PostCard, which wakes on every graph broadcast.
// Without memo the tray and its animated values rebuild on every card re-render.
const ReactionBar = React.memo(function ReactionBar({
  kind,
  count,
  mix = [],
  showMix = false,
  likeOnly = false,
  small = false,
  emptyLabel = '',
  onDark = false,
  rail = false,
  signedIn,
  lock = null,
  onToast,
  onHold,
  onTrayClose,
  onReact,
  onNeedSignIn,
}: Props) {
  const { theme, t } = useApp();
  const [tray, setTray] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const held = useRef(false);
  const up = useRef(false);
  const punch = useRef(new Animated.Value(1)).current;
  const trayRise = useRef(new Animated.Value(0)).current;
  const was = useRef<ReactionKind | undefined>(kind);
  const list = likeOnly ? REACTIONS.filter(r => r.kind === 'like') : REACTIONS;
  const trayWidth = list.length * (TRAY_ITEM + TRAY_GAP) - TRAY_GAP + 14;

  // The receipt for a reaction landing: the thumb punches once, the number stays put.
  useEffect(() => {
    if (was.current === kind) return;
    was.current = kind;
    punch.setValue(1);
    Animated.sequence([
      Animated.timing(punch, {
        toValue: 1.26,
        duration: 106,
        easing: Easing.bezier(0.2, 0.8, 0.3, 1.4),
        useNativeDriver: true,
      }),
      Animated.timing(punch, {
        toValue: 1,
        duration: 174,
        easing: Easing.bezier(0.2, 0.8, 0.3, 1.4),
        useNativeDriver: true,
      }),
    ]).start();
  }, [kind, punch]);

  const open = useCallback(() => {
    if (lock) { onToast?.(lock.msg); return; }
    if (!signedIn || likeOnly || !box.current) return;
    onHold?.();
    const screen = Dimensions.get('window');
    box.current.measureInWindow((x, y, _w, h) => {
      // The tray rides directly above the button it came from, and falls below it only
      // when the card has scrolled near the top of the window. The site measures the
      // same 86px band; the app sits on the tray's own height so its foot nearly
      // touches the thumb instead of floating a hand's width over it.
      const rawTop = y > 100 ? y - TRAY_HEIGHT - 4 : y + h + 8;
      const left = Math.max(8, Math.min(x - 8, screen.width - trayWidth - 8));
      const top = Math.max(8, Math.min(rawTop, screen.height - TRAY_HEIGHT - 14));
      up.current = true;
      setTray({ left, top });
    });
  }, [signedIn, likeOnly, trayWidth, lock, onToast, onHold]);

  // The sheet that lent the hold its seat hears about the tray going away, whichever
  // way it went: a reader who gave up on the tray still wants the keys back.
  const close = () => {
    if (!up.current) return;
    up.current = false;
    onTrayClose?.();
    setTray(null);
  };

  // The tray itself arrives the way the site's does: faded up out of the button,
  // a hair smaller than it settles at.
  useEffect(() => {
    if (!tray) { trayRise.setValue(0); return; }
    Animated.timing(trayRise, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [tray, trayRise]);

  // A plain like on the dark plate reads lifted toward the sky, and the other
  // four wear the pale rose the media page gives them.
  const ink = kind
    ? onDark || rail
      ? (kind === 'like' ? (rail ? '#5B9BFF' : '#9CC3FF') : (rail ? '#FF5D6C' : '#FFD9DC'))
      : (kind === 'like' ? theme.titleLink : theme.brand)
    : (onDark || rail ? '#FFFFFF' : theme.actionInk);
  // The rail tells a felt reaction by its ring rather than by filling the disc.
  const railBorder = !kind
    ? 'rgba(255,255,255,.16)'
    : kind === 'like' ? 'rgba(91,155,255,.55)' : 'rgba(255,93,108,.55)';

  const glyph = (
    showMix && mix.length ? (
      <ReactionMix kinds={mix} size={rail ? 19 : (small ? 16 : 19)} />
    ) : kind && kind !== 'like' && !likeOnly ? (
      <ReactionArt kind={kind} size={rail ? 24 : (small ? 18 : 24)} />
    ) : (
      <Icon name="thumb" size={rail ? 21 : (small ? 17 : 22)} color={ink} />
    )
  );
  const tally = count > 0 ? compact(count) : emptyLabel;

  return (
    <View ref={box} style={rail ? s.wrapRail : (small ? s.wrapSmall : s.wrap)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={likeOnly ? t('like') : t(kind || 'like')}
        accessibilityState={{ selected: !!kind }}
        delayLongPress={400}
        onLongPress={() => {
          held.current = true;
          open();
        }}
        onPressIn={() => { held.current = false; }}
        onPress={() => {
          if (held.current) { held.current = false; return; }
          if (lock) { onToast?.(lock.msg); return; }
          if (!signedIn) { onNeedSignIn(); return; }
          // One tap, one like: whatever was left on this row becomes a like
          // rather than clearing, so the first tap always means the same thing.
          onReact(kind || 'like');
        }}
        style={({ pressed }) => rail
          ? [
            s.railTrigger,
            {
              opacity: lock ? 0.45 : 1,
              transform: [{ scale: pressed && !lock ? 0.92 : 1 }],
            },
          ]
          : [
            s.trigger,
            small ? s.triggerSmall : null,
            {
              opacity: lock ? 0.45 : pressed ? 0.95 : 1,
              transform: [{ scale: pressed && !lock ? 0.95 : 1 }],
            },
          ]}
      >
        {rail ? (
          <>
            <View style={[s.disc, { borderColor: railBorder }]}>
              <Animated.View style={{ transform: [{ scale: punch }] }}>{glyph}</Animated.View>
            </View>
            <Text allowFontScaling={false} style={[s.railLabel, { color: '#FFFFFF' }]}>
              {tally}
            </Text>
          </>
        ) : (
          <>
            <Animated.View style={{ transform: [{ scale: punch }] }}>{glyph}</Animated.View>
            <Text allowFontScaling={false} style={[s.label, small ? s.labelSmall : null, { color: ink }]}>
              {tally}
            </Text>
          </>
        )}
      </Pressable>

      {tray && (
        <Modal visible transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
          <View style={StyleSheet.absoluteFill}>
            <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />
            <Animated.View
              style={[
                s.tray,
                {
                  left: tray.left,
                  top: tray.top,
                  width: trayWidth,
                  backgroundColor: rail ? '#15181E' : theme.paper,
                  borderColor: rail ? 'rgba(255,255,255,.14)' : theme.line,
                  opacity: trayRise,
                  transform: [
                    { translateY: trayRise.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
                    { scale: trayRise.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
                  ],
                },
              ]}
            >
              {list.map((r, i) => (
                <TrayItem
                  key={r.kind}
                  index={i}
                  kind={r.kind}
                  picked={kind === r.kind}
                  onDark={rail}
                  onPick={() => { onReact(r.kind); close(); }}
                />
              ))}
            </Animated.View>
          </View>
        </Modal>
      )}
    </View>
  );
});

export default ReactionBar;

function TrayItem({
  kind,
  index,
  picked,
  onDark = false,
  onPick,
}: {
  kind: ReactionKind;
  index: number;
  picked: boolean;
  onDark?: boolean;
  onPick: () => void;
}) {
  const { theme, t } = useApp();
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
      accessibilityState={{ selected: picked }}
      onPress={onPick}
      style={s.item}
    >
      <Animated.View
        style={{
          opacity: rise,
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
            { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) },
          ],
        }}
      >
        <ReactionArt kind={kind} size={40} />
      </Animated.View>
      <Text
        allowFontScaling={false}
        style={[
          s.itemLabel,
          {
            color: picked
              ? (onDark ? '#FF5D6C' : theme.brand)
              : (onDark ? '#F2F4F7' : theme.ink),
          },
          picked ? { fontWeight: '800' } : null,
        ]}
      >
        {t(kind)}
      </Text>
    </Pressable>
  );
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

/**
 * The line a post wears its reactions on: the kinds people reached for, then the
 * names, then the rest of the crowd behind a count. It sits above the buttons
 * because the buttons answer for one person and this answers for everybody.
 */
export function ReactionSummary({
  mix,
  people,
  total,
  onOpen,
}: {
  mix: ReactionKind[];
  people: { name: string; me: boolean }[];
  total: number;
  onOpen: () => void;
}) {
  const { theme, t } = useApp();
  if (!total) return null;
  const label = (p: { name: string; me: boolean }) => (p.me ? t('you') : p.name);
  const shown = people.slice(0, 2);
  const others = Math.max(0, total - shown.length);
  const text = !shown.length
    ? compact(total)
    : shown.length === 1
      ? others > 0 ? `${label(shown[0])} and ${compact(others)} others` : label(shown[0])
      : others > 0
        ? `${label(shown[0])}, ${firstName(label(shown[1]))} and ${compact(others)} others`
        : `${label(shown[0])}, ${label(shown[1])}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}, ${t('reactorsTitle')}`}
      onPress={onOpen}
      hitSlop={6}
      style={s.summary}
    >
      {mix.length > 0 && (
        <View style={s.stack}>
          {mix.map((kind, i) => (
            <View
              key={kind}
              style={[s.chip, i ? { marginLeft: -5 } : null, { borderColor: theme.paper, backgroundColor: theme.paper }]}
            >
              <ReactionArt kind={kind} size={21} />
            </View>
          ))}
        </View>
      )}
      <Text allowFontScaling={false} numberOfLines={1} style={[s.summaryText, { color: theme.ink }]}>
        {text}
      </Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginLeft: -7,
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 9,
    maxWidth: '100%',
  },
  stack: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  chip: {
    borderRadius: 11,
    borderWidth: 1.5,
  },
  summaryText: { fontSize: 14, fontWeight: '600', flexShrink: 1 },

  wrapSmall: { alignItems: 'center' },
  wrapRail: { alignItems: 'center' },
  /** The disc plus the 15px band its count hangs in. */
  railTrigger: { width: 42, height: 57, alignItems: 'center' },
  disc: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,12,16,.45)',
  },
  railLabel: {
    position: 'absolute',
    bottom: 0,
    left: -8,
    width: 58,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 11,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0,0,0,.85)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
  trigger: {
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingLeft: 9,
    paddingRight: 15,
    borderRadius: 999,
  },
  triggerSmall: {
    minHeight: 28,
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  label: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  labelSmall: { fontSize: 11 },
  tray: {
    position: 'absolute',
    flexDirection: 'row',
    gap: 2,
    paddingTop: 9,
    paddingHorizontal: 7,
    paddingBottom: 7,
    borderRadius: 24,
    borderWidth: 1,
    elevation: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.21,
    shadowRadius: 17,
    shadowOffset: { width: 0, height: 8 },
  },
  item: { width: TRAY_ITEM, alignItems: 'center', gap: 3 },
  itemLabel: { fontSize: 10 },
});
