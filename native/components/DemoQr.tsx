import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { useApp } from '../lib/AppContext';
import { hash } from '../lib/feed';

/**
 * The same unfakeable-looking fake code the site paints when the desk has not uploaded a
 * real QR: 21 cells across, drawn from the seat and the amount so it does not change while
 * the buyer is looking at it. Nothing behind it moves money, and the copy under it says so.
 */

const N = 21;

export default function DemoQr({ seed }: { seed: string }) {
  const { theme } = useApp();
  const cells = useMemo(() => {
    const out: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
    let h = hash(seed);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        h = (Math.imul(h, 16777619) ^ (x * 31 + y * 17)) >>> 0;
        out[y][x] = h % 100 < 46;
      }
    }
    const finder = (ox: number, oy: number) => {
      for (let y = -1; y < 8; y++) {
        for (let x = -1; x < 8; x++) {
          const px = ox + x;
          const py = oy + y;
          if (px < 0 || py < 0 || px >= N || py >= N) continue;
          const border = x >= 0 && x < 7 && y >= 0 && y < 7 && (x === 0 || x === 6 || y === 0 || y === 6);
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          out[py][px] = border || core;
        }
      }
    };
    finder(0, 0);
    finder(14, 0);
    finder(0, 14);
    return out;
  }, [seed]);

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="Demo payment QR"
      style={[s.frame, { borderColor: theme.line }]}
    >
      <Svg width={130} height={130} viewBox="0 0 21 21">
        <Rect x={0} y={0} width={21} height={21} fill="#FFFFFF" />
        {cells.map((row, y) => row.map((on, x) => (
          on ? <Rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#101114" /> : null
        )))}
      </Svg>
    </View>
  );
}

const s = StyleSheet.create({
  // .wallet-qr: 148 across, 8 of white around the drawing, the corners taken off.
  frame: {
    width: 132, height: 132, borderRadius: 10, borderWidth: 1,
    backgroundColor: '#FFFFFF', overflow: 'hidden', flexShrink: 0,
  },
});
