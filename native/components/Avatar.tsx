import React from 'react';
import { Image, Text, View } from 'react-native';
import { mediaUrl } from '../lib/api';
import { hash, initials } from '../lib/feed';

// The six pairs the site draws its placeholder discs from, in the order a person's
// id picks one. The site paints each as a 135deg gradient; with no gradient module
// in the app the darker stop is the tone the disc reads as at this size.
const PALETTES = [
  '#8F0102',
  '#C77400',
  '#3A3D42',
  '#E40104',
  '#2B3138',
  '#FDA041',
];

export interface AvatarPerson {
  id?: number;
  name?: string;
  username: string;
  avatar?: string;
}

// Memoised: Avatar renders inside every PostCard, every menu row, every chat row.
// Without memo, a graph broadcast that wakes ten cards re-renders ten Avatars even
// though their person prop has not moved.
const Avatar = React.memo(function Avatar({ person, size = 44 }: { person: AvatarPerson; size?: number }) {
  const src = mediaUrl(person.avatar);
  if (src) {
    return (
      <Image
        source={{ uri: src }}
        accessibilityLabel={person.username}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        resizeMode="cover"
        resizeMethod="resize"
      />
    );
  }
  const bg = PALETTES[hash(String(person.id || person.username)) % PALETTES.length];
  return (
    <View
      accessibilityLabel={person.username}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Text
        allowFontScaling={false}
        style={{
          color: '#FFFFFF',
          fontWeight: '800',
          fontSize: Math.max(11, Math.round(size * 0.38)),
          letterSpacing: 0.4,
        }}
      >
        {initials(person.name || person.username)}
      </Text>
    </View>
  );
});

export default Avatar;
