import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

// The site draws this as a shield with a gradient fill and a white tick cut into
// it. Ionicons carries the same silhouette in one glyph, so the seal is that glyph
// in the flatter of the site's two blues.
export default function VerifiedBadge({ size = 18 }: { size?: number }) {
  return (
    <View
      accessibilityLabel="Verified account"
      accessibilityRole="image"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
    >
      <Ionicons name="shield-checkmark" size={size} color="#218CE0" />
    </View>
  );
}
