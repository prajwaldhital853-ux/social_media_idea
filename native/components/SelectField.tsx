import React, { useRef, useState } from 'react';
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { useLift } from './AuthScreen';
import type { Theme } from '../lib/theme';

interface Props {
  /** What the box is named, and what the sheet is titled. */
  label: string;
  options: string[];
  value: string;
  onPick: (next: string) => void;
  invalid?: boolean;
  /** The sign-in pages are dark whatever the phone is set to, so they name their palette. */
  palette?: Theme;
}

/**
 * The site's country select. A phone has no `<select>`, so the box opens a list
 * with the same one choice in it and the same word already standing on it.
 */
export default function SelectField({ label, options, value, onPick, invalid, palette }: Props) {
  const { t, theme: current } = useApp();
  const theme = palette ?? current;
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
        style={[
          s.box,
          // A sign-in page paints its fields on true black, so a box filled with the
          // page's own colour has nothing to see: the country was a black hole with a
          // hairline round it. The sheet's colour is what tells the reader it is a box.
          { borderColor: theme.line, backgroundColor: palette ? theme.surface : theme.paper },
          invalid && { borderColor: theme.red },
        ]}
        onPress={enter}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={[s.text, { color: value ? theme.ink : theme.muted }] } numberOfLines={1}>
          {value || label}
        </Text>
        <Icon name="down" size={17} color={theme.muted} />
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable
          style={[s.backdrop, { paddingBottom: insets.bottom + 12 }]}
          onPress={() => setOpen(false)}
        >
          <Pressable
            style={[
              s.sheet,
              { backgroundColor: theme.surface, borderColor: palette ? theme.muted : theme.line },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={[s.head, { color: theme.muted }]}>{label}</Text>
            <ScrollView style={s.list} keyboardShouldPersistTaps="handled">
              {options.map((option) => (
                <Pressable
                  key={option}
                  style={[
                    s.row,
                    { borderBottomColor: theme.line },
                    option === value && { backgroundColor: theme.brandTint },
                  ]}
                  onPress={() => { onPick(option); setOpen(false); }}
                >
                  <Text
                    style={[
                      s.rowText,
                      { color: theme.ink },
                      option === value && { fontWeight: '700' },
                    ]}
                  >
                    {option}
                  </Text>
                  {option === value ? <Icon name="check" size={17} color={theme.brand} /> : null}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable style={[s.cancel, { borderTopColor: theme.line }]} onPress={() => setOpen(false)}>
              <Text style={[s.cancelText, { color: theme.muted }]}>{t('close')}</Text>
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
    width: '100%', borderWidth: 1, borderRadius: 4,
    paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12,
  },
  text: { fontSize: 15, flex: 1 },
  backdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end', paddingBottom: 40, paddingHorizontal: 20,
  },
  sheet: {
    width: '100%', maxWidth: 420, alignSelf: 'center',
    borderWidth: 1, borderRadius: 16, paddingVertical: 10,
  },
  head: {
    fontSize: 13, fontWeight: '700',
    paddingHorizontal: 16, paddingBottom: 8, paddingTop: 4,
  },
  list: { maxHeight: 220 },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 13, gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowText: { fontSize: 15, flex: 1 },
  cancel: { paddingVertical: 12, paddingHorizontal: 16, borderTopWidth: 1 },
  cancelText: { fontSize: 15, textAlign: 'center' },
});
