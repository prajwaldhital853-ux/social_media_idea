import React, { useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { useLift } from './AuthScreen';
import { dark as theme } from '../lib/theme';

interface Props {
  /** What the box is named, and what the sheet is titled. */
  label: string;
  options: string[];
  value: string;
  onPick: (next: string) => void;
  invalid?: boolean;
}

/**
 * The site's country select. A phone has no `<select>`, so the box opens a list
 * with the same one choice in it and the same word already standing on it.
 */
export default function SelectField({ label, options, value, onPick, invalid }: Props) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const lift = useLift();
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const [open, setOpen] = useState(false);

  /**
   * The keys and the sheet cannot share the foot of the screen: the site's select
   * hands the tap to a picker and the text field lets go of the keyboard, so the
   * app does the same. The box is carried up by the height the sheet takes so the
   * choice it is answering stays on screen with the list.
   */
  const enter = () => {
    Keyboard.dismiss();
    lift(box.current, 300);
    setOpen(true);
  };

  return (
    <View ref={box}>
      <Pressable
        style={[s.box, invalid ? s.boxBad : null]}
        onPress={enter}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={[s.text, value ? null : s.textOff]} numberOfLines={1}>{value || label}</Text>
        <Ionicons name="chevron-down" size={17} color={theme.muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable
          style={[s.backdrop, { paddingBottom: insets.bottom + 12 }]}
          onPress={() => setOpen(false)}
        >
          <Pressable style={s.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={s.head}>{label}</Text>
            <ScrollView style={s.list} keyboardShouldPersistTaps="handled">
              {options.map((option) => (
                <Pressable
                  key={option}
                  style={[s.row, option === value ? s.rowOn : null]}
                  onPress={() => { onPick(option); setOpen(false); }}
                >
                  <Text style={[s.rowText, option === value ? s.rowTextOn : null]}>{option}</Text>
                  {option === value ? <Ionicons name="checkmark" size={17} color={theme.brand} /> : null}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable style={s.cancel} onPress={() => setOpen(false)}>
              <Text style={s.cancelText}>{t('close')}</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    width: '100%', borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12,
  },
  boxBad: { borderColor: theme.red },
  text: { fontSize: 15, color: theme.ink, flex: 1 },
  textOff: { color: theme.muted },
  backdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end', paddingBottom: 40, paddingHorizontal: 20,
  },
  sheet: {
    width: '100%', maxWidth: 420, alignSelf: 'center', backgroundColor: theme.surface,
    borderWidth: 1, borderColor: theme.line, borderRadius: 16, paddingVertical: 10,
  },
  head: {
    fontSize: 13, fontWeight: '700', color: theme.muted,
    paddingHorizontal: 16, paddingBottom: 8, paddingTop: 4,
  },
  list: { maxHeight: 180 },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 13, gap: 10,
  },
  rowOn: { backgroundColor: theme.brandTint },
  rowText: { fontSize: 15, color: theme.ink, flex: 1 },
  rowTextOn: { fontWeight: '700' },
  cancel: { paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: 1, borderTopColor: theme.line },
  cancelText: { fontSize: 15, color: theme.muted, textAlign: 'center' },
});
