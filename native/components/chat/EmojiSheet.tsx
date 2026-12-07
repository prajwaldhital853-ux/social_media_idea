import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../../lib/AppContext';
import { EMOJIS } from '../../lib/chat';

interface Props {
  onPick: (em: string) => void;
}

/**
 * The tray the smiley button opens: the site's own 8-column grid, hung above the
 * composer rather than laid over the thread, so a message stays on screen while a
 * face is picked from the list.
 */
export default function ChatEmojiTray({ onPick }: Props) {
  const { t, theme } = useApp();
  return (
    <View style={[styles.tray, { backgroundColor: theme.paper, borderColor: theme.line }]}>
      <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always">
        <View style={styles.grid} accessibilityRole="list" accessibilityLabel={t('emojiPicker')}>
          {EMOJIS.map(em => (
            <Pressable
              key={em}
              accessibilityRole="button"
              accessibilityLabel={em}
              onPress={() => onPick(em)}
              style={({ pressed }) => [styles.cell, pressed && { backgroundColor: theme.tint }]}
            >
              <Text allowFontScaling={false} style={styles.face}>{em}</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  tray: {
    position: 'absolute',
    right: 10,
    bottom: '100%',
    marginBottom: 8,
    width: 336,
    maxWidth: '94%',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  scroll: { maxHeight: 216 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  // Eight across, the same as the site's grid, so the same 40 faces end the same line.
  cell: { width: '12.5%', height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  face: { fontSize: 22 },
});
