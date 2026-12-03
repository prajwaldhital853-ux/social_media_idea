import React, { createContext, useContext, useEffect } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useApp } from '../lib/AppContext';

/**
 * The two grey rows the site shows while page one is still on the wire, and the
 * band that travels across them. The page keeps one clock so every skeleton on it
 * shimmers in step, the way one shared background-position does in CSS.
 */
const Clock = createContext<Animated.Value | null>(null);

const BAND = 150;
const TRAVEL = 360;

export function SkeletonBar({ width, height, round = 8 }: { width: number | `${number}%`; height: number; round?: number }) {
  const { theme } = useApp();
  const t = useContext(Clock);
  /**
   * The band crosses a fixed distance and is clipped by the row, so nothing here has to
   * know how wide the row is. Measuring each row and re-laying it out mid-animation is
   * what made a page of these stutter instead of shimmer.
   */
  return (
    <View style={{ width, height, borderRadius: round, backgroundColor: theme.surface, overflow: 'hidden' }}>
      {t ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              width: BAND,
              backgroundColor: theme.tint,
              transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-BAND, TRAVEL] }) }],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

export default function FeedSkeleton() {
  const { theme } = useApp();
  const t = useContext(Clock);
  return (
    <View style={[s.card, { backgroundColor: theme.paper, borderColor: theme.line }]}>
      <View style={s.head}>
        <SkeletonBar width={44} height={44} round={22} />
        <View style={s.lines}>
          <SkeletonBar width="62%" height={11} />
          <SkeletonBar width="40%" height={9} />
        </View>
      </View>
      <SkeletonBar width="100%" height={180} round={12} />
      <View style={s.lines}>
        <SkeletonBar width="88%" height={11} />
        <SkeletonBar width="64%" height={9} />
      </View>
    </View>
  );
}

/** One 1.3s linear loop, shared by every skeleton the screen paints. */
export function ShimmerClock({ children }: { children: React.ReactNode }) {
  const value = React.useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(value, { toValue: 1, duration: 1300, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [value]);
  return <Clock.Provider value={value}>{children}</Clock.Provider>;
}

const s = StyleSheet.create({
  card: {
    gap: 12,
    marginBottom: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 16,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lines: { flex: 1, gap: 7 },
});
