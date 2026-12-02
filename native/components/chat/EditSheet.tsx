import { useEffect, useRef, useState } from 'react';
import {
  Modal, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../../lib/AppContext';
import { capWords, WORD_CHARS, type ChatMsg } from '../../lib/chat';

interface Props {
  row: ChatMsg;
  onSave: (text: string) => Promise<boolean> | boolean;
  onClose: () => void;
}

/**
 * Reword one of my own messages. The site's own dialog: a cross on the left that
 * gives up, the words in the middle, a tick on the right that carries the change.
 * Nothing is sent until the tick is pressed, so closing it halfway leaves the
 * original sentence exactly where it was.
 */
export default function ChatEditSheet({ row, onSave, onClose }: Props) {
  const { t, theme } = useApp();
  const [text, setText] = useState(row.text);
  const field = useRef<TextInput | null>(null);

  useEffect(() => {
    // The site puts the caret at the end of the sentence rather than selecting it,
    // so the first keystroke adds a word instead of replacing the row.
    const id = setTimeout(() => field.current?.focus(), 120);
    return () => clearTimeout(id);
  }, []);

  const submit = () => {
    const body = text.trim();
    // A dialog opened by mistake must not mark a message edited.
    if (!body || body === row.text) { onClose(); return; }
    void onSave(body);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable
          accessibilityRole="dialog"
          onPress={e => e.stopPropagation()}
          style={[styles.card, { backgroundColor: theme.paper, borderColor: theme.line }]}
        >
          <View style={[styles.head, { borderColor: theme.line }]}>
            <Pressable hitSlop={10} accessibilityLabel={t('cancel')} onPress={onClose} style={styles.button}>
              <Ionicons name="close" size={20} color={theme.ink} />
            </Pressable>
            <Text allowFontScaling={false} style={[styles.title, { color: theme.ink }]}>{t('editMessage')}</Text>
            <Pressable
              hitSlop={10}
              accessibilityLabel={t('saveEdit')}
              onPress={submit}
              disabled={!text.trim()}
              style={[styles.button, !text.trim() && styles.off]}
            >
              <Ionicons name="checkmark" size={20} color={theme.brand} />
            </Pressable>
          </View>
          <TextInput
            ref={field}
            value={text}
            onChangeText={(v) => setText(capWords(v))}
            multiline
            maxLength={WORD_CHARS}
            accessibilityLabel={t('editMessage')}
            style={[styles.field, { color: theme.ink, borderColor: theme.line, backgroundColor: theme.surface }]}
          />
          <Text allowFontScaling={false} style={[styles.note, { color: theme.muted }]}>{t('editMarkNote')}</Text>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(91,112,131,0.4)', alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '90%',
    maxWidth: 460,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  button: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  title: { flex: 1, textAlign: 'center', fontSize: 14, fontWeight: '700' },
  field: {
    minHeight: 84,
    marginTop: 12,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    fontSize: 15,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
  note: { marginTop: 8, fontSize: 11.5 },
});
