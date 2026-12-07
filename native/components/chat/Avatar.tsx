import { Image, Text, View } from 'react-native';
import { mediaUrl } from '../../lib/api';
import type { ChatPerson } from '../../lib/chat';

// The same six pairs the site's fallback disc is painted with.
const PALETTES = [
  ['#E40104', '#8F0102'],
  ['#FDA041', '#C77400'],
  ['#101114', '#3A3D42'],
  ['#B80103', '#E40104'],
  ['#5A6470', '#2B3138'],
  ['#A85E00', '#FDA041'],
];

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const initials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
};

interface Props {
  person?: ChatPerson | null;
  size?: number;
}

export default function ChatAvatar({ person, size = 44 }: Props) {
  const src = person?.avatar ? mediaUrl(person.avatar) : null;
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (src) return <Image source={{ uri: src }} style={round} resizeMethod="resize" />;
  const [a] = PALETTES[hash(person?.id || person?.username || '') % PALETTES.length];
  return (
    <View style={[round, { backgroundColor: a, alignItems: 'center', justifyContent: 'center' }]}>
      <Text
        allowFontScaling={false}
        style={{ color: '#FFFFFF', fontWeight: '800', fontSize: Math.max(11, Math.round(size * 0.38)), letterSpacing: 0.3 }}
      >
        {initials(person?.name || person?.username || '?')}
      </Text>
    </View>
  );
}
