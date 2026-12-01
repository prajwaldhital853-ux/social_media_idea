import React from 'react';
import { View } from 'react-native';
import { Defs, LinearGradient, Path, Stop, Svg } from 'react-native-svg';

// The site's own seal: a shield filled with the blue ramp and a white tick cut
// into it, drawn from the same two paths components/VerifiedBadge.tsx ships.
export default function VerifiedBadge({ size = 18 }: { size?: number }) {
  return (
    <View
      accessibilityLabel="Verified account"
      accessibilityRole="image"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Defs>
          <LinearGradient id="seal" x1={4} y1={2} x2={20} y2={22} gradientUnits="userSpaceOnUse">
            <Stop offset="0%" stopColor="#3099ED" />
            <Stop offset="100%" stopColor="#1874CF" />
          </LinearGradient>
        </Defs>
        <Path
          fill="url(#seal)"
          d="M12 1.8c.4 0 .8.1 1.2.3l6.4 2.7c.8.3 1.3 1.1 1.3 1.9v4.6c0 5-3.6 9.2-8.4 10.6-.3.1-.7.1-1 0C6.7 20.5 3.1 16.3 3.1 11.3V6.7c0-.8.5-1.6 1.3-1.9l6.4-2.7c.4-.2.8-.3 1.2-.3z"
        />
        <Path
          d="M8 12.2l2.7 2.7L16.2 9.4"
          fill="none"
          stroke="#fff"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}
