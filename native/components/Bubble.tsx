import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Defs, LinearGradient, Rect, Stop, Svg } from 'react-native-svg';

/**
 * The site paints its chooser tiles and its addon bubbles with a 135° gradient.
 * React Native has no gradient background, so the two stops are drawn behind the
 * glyph in the same direction and the child sits on top of them.
 */
export default function Bubble({
  size,
  radius,
  from,
  to,
  id,
  style,
  children,
}: {
  size: number;
  radius: number;
  from: string;
  to: string;
  id: string;
  style?: object;
  children?: React.ReactNode;
}) {
  return (
    <View
      style={[
        { width: size, height: size, borderRadius: radius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
        style,
      ]}
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={id} x1={0} y1={0} x2={size} y2={size} gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={from} />
            <Stop offset="1" stopColor={to} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={size} height={size} rx={radius} fill={`url(#${id})`} />
      </Svg>
      {children}
    </View>
  );
}
