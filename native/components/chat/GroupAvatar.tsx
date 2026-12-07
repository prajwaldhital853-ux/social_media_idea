import { Image, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ChatAvatar from './Avatar';
import { useApp } from '../../lib/AppContext';
import { mediaUrl } from '../../lib/api';
import type { ChatGroup, ChatPerson } from '../../lib/chat';

interface Props {
  group: ChatGroup | null;
  size?: number;
}

/**
 * The picture a room keeps: its own face when whoever opened it gave it one, otherwise the
 * first two members the server picked to stand for the crowd, so a family group reads as the
 * family rather than as a stranger's face wearing the group's name. A room nobody is left in
 * falls back to the mark, the same two-face disc the site's `.inbox-row-group-avatar` paints.
 */
export default function ChatGroupAvatar({ group, size = 52 }: Props) {
  const { theme } = useApp();
  const faces = ((Array.isArray(group?.faces) ? group.faces : []) as ChatPerson[]).filter(Boolean).slice(0, 2);
  const half = Math.round(size * 0.62);
  const src = group?.avatar ? mediaUrl(group.avatar) : null;
  return (
    <View
      style={[styles.frame, { width: size, height: size, borderColor: theme.line, backgroundColor: theme.surface }]}
      accessibilityIgnoresInvertColors
    >
      {src ? (
        <Image source={{ uri: src }} style={styles.photo} accessibilityIgnoresInvertColors resizeMode="cover" resizeMethod="resize" />
      ) : faces.length ? faces.map(person => (
        <View key={person.id} style={styles.face}>
          <ChatAvatar person={person} size={half} />
        </View>
      )) : (
        <Ionicons name="people" size={Math.round(size * 0.46)} color={theme.muted} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
    flexShrink: 0,
  },
  // A room's own face takes the whole disc, and the frame's own clipping keeps it round.
  photo: { width: '100%', height: '100%' },
  // React Native has no inline box to collapse, so the two faces need nothing beyond the
  // frame's own gap to sit where the site puts them.
  face: { flexShrink: 0 },
});
