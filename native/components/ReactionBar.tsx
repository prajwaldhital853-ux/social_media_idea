import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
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
  onReact: (kind: ReactionKind) => void;
  onNeedSignIn: () => void;
}

/**
 * A tray, asked for in window coordinates, with the five faces and the person who
 * picked one. The same panel is painted inside the bar's own window or inside a sheet
 * that hosts it, which is why everything it needs travels with it.
 */
type TraySpec = {
  left: number;
  top: number;
  width: number;
  dark: boolean;
  kinds: ReactionKind[];
  picked?: ReactionKind;
  onPick: (kind: ReactionKind) => void;
};

type TrayHost = { show: (spec: TraySpec) => void; hide: () => void };
const TrayLayer = createContext<TrayHost | null>(null);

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
  onReact,
  onNeedSignIn,
}: Props) {
  const { theme, t } = useApp();
  // A sheet that hosts a layer paints the tray there and keeps its keyboard standing;
  // everywhere else the tray floats in a window of its own.
  const host = useContext(TrayLayer);
  const [tray, setTray] = useState<TraySpec | null>(null);
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const held = useRef(false);
  const punch = useRef(new Animated.Value(1)).current;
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
    const screen = Dimensions.get('window');
    box.current.measureInWindow((x, y, _w, h) => {
      // The tray rides directly above the button it came from, and falls below it only
      // when the card has scrolled near the top of the window. The site measures the
      // same 86px band; the app sits on the tray's own height so its foot nearly
      // touches the thumb instead of floating a hand's width over it.
      const rawTop = y > 100 ? y - TRAY_HEIGHT - 4 : y + h + 8;
      const left = Math.max(8, Math.min(x - 8, screen.width - trayWidth - 8));
      const top = Math.max(8, Math.min(rawTop, screen.height - TRAY_HEIGHT - 14));
      const spec: TraySpec = {
        left,
        top,
        width: trayWidth,
        dark: rail,
        kinds: list.map(r => r.kind),
        picked: kind,
        onPick: k => onReact(k),
      };
      // A sheet that hosts the tray in its own layer keeps the keys standing under it.
      // Without a host the tray has to float over every card between it and the window,
      // which only a window of its own can do.
      if (host) { host.show(spec); return; }
      setTray(spec);
    });
  }, [signedIn, likeOnly, trayWidth, lock, onToast, rail, list, kind, onReact, host]);

  const close = () => setTray(null);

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
            <TrayPanel spec={tray} onClose={close} />
          </View>
        </Modal>
      )}
    </View>
  );
});

export default ReactionBar;

/**
 * The tray: the five faces, arriving the way the site's does. It carries its own
 * position so it can be painted either in the bar's window or in a sheet's layer.
 */
function TrayPanel({ spec, onClose }: { spec: TraySpec; onClose: () => void }) {
  const { theme } = useApp();
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(rise, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [rise]);
  return (
    <Animated.View
      style={[
        s.tray,
        {
          left: spec.left,
          top: spec.top,
          width: spec.width,
          backgroundColor: spec.dark ? '#15181E' : theme.paper,
          borderColor: spec.dark ? 'rgba(255,255,255,.14)' : theme.line,
          opacity: rise,
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
            { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
          ],
        },
      ]}
    >
      {spec.kinds.map((kind, i) => (
        <TrayItem
          key={kind}
          index={i}
          kind={kind}
          picked={spec.picked === kind}
          onDark={spec.dark}
          onPick={() => { spec.onPick(kind); onClose(); }}
        />
      ))}
    </Animated.View>
  );
}

/**
 * A surface a sheet hands to every reaction bar inside it, the site's portal onto the
 * body. The tray a bar asks for is painted here instead of in a `Modal` of its own, and
 * on Android that is the whole difference: a Modal is a second window, and the phone
 * takes the keyboard down for it, so a reader choosing a face out of a half-written
 * comment lost the keys they were typing with.
 *
 * The tray arrives in window coordinates, so the layer's own corner is measured and
 * taken back out. A sheet that hosts this need not sit at that corner.
 */
export function ReactionTrayLayer({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const [tray, setTray] = useState<TraySpec | null>(null);
  const surface = useRef<React.ComponentRef<typeof View> | null>(null);
  const show = useCallback((spec: TraySpec) => {
    const node = surface.current;
    if (!node) { setTray(spec); return; }
    node.measureInWindow((x, y) => setTray({ ...spec, left: spec.left - x, top: spec.top - y }));
  }, []);
  const hide = useCallback(() => setTray(null), []);
  const host = useMemo(() => ({ show, hide }), [show, hide]);
  return (
    <TrayLayer.Provider value={host}>
      <View ref={surface} style={style ? [s.layer, style] : s.layer} pointerEvents="box-none">
        {children}
        {tray && (
          <>
            <Pressable style={s.backdrop} onPress={hide} accessibilityLabel="Close" />
            <TrayPanel spec={tray} onClose={hide} />
          </>
        )}
      </View>
    </TrayLayer.Provider>
  );
}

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
  /** The sheet's own top layer: the whole surface, with the tray and its shade over it. */
  layer: { flex: 1 },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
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
