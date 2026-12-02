import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useApp } from '../lib/AppContext';
import { findCity, suggestCities } from '../lib/cities';
import { useLift } from './AuthScreen';
import { dark as theme } from '../lib/theme';

interface Props {
  /** Whatever is typed, held by the caller: a half-typed name is not an answer yet. */
  text: string;
  onText: (next: string) => void;
  /** A name out of the list, written the way the list writes it. The only way a city travels. */
  onPick: (name: string) => void;
  placeholder?: string;
  invalid?: boolean;
}

/**
 * A city box that can only be answered with a real Nepali city, with its list
 * under the box the way the site puts it there. A promotion aimed at "Kathmandu"
 * and one aimed at "ktm" are one campaign that reaches nobody.
 */
export default function CityField({ text, onText, onPick, placeholder, invalid }: Props) {
  const { t } = useApp();
  const lift = useLift();
  const box = useRef<React.ComponentRef<typeof View>>(null);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [open, setOpen] = useState(false);
  const matches = suggestCities(text);
  const exact = findCity(text);

  useEffect(() => () => { if (closing.current) clearTimeout(closing.current); }, []);

  const pick = (name: string) => {
    onPick(name);
    setOpen(false);
  };

  const focus = () => {
    if (closing.current) clearTimeout(closing.current);
    setOpen(true);
    // Room for the list, so the box is not merely above the keys but the whole
    // answer is on screen with it.
    lift(box.current, 190);
  };

  const blur = () => {
    // A phone lifts the focus out of the box before a row's press is finished, so
    // the list would be gone by the time the finger came up. A name typed exactly
    // right still commits, and the list goes a moment later.
    if (closing.current) clearTimeout(closing.current);
    if (exact && exact !== text) pick(exact);
    closing.current = setTimeout(() => setOpen(false), 220);
  };

  return (
    <View ref={box} style={s.wrap}>
      <TextInput
        style={[s.input, open ? s.inputOn : null, invalid ? s.inputBad : null]}
        value={text}
        maxLength={40}
        autoCapitalize="none"
        autoComplete="off"
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        onChangeText={(next) => { onText(next); setOpen(true); }}
        onFocus={focus}
        onBlur={blur}
      />
      {open && matches.length > 0 ? (
        <ScrollView style={s.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {matches.map((name) => (
            <Pressable
              key={name}
              style={[s.row, name === text ? s.rowOn : null]}
              onPressIn={() => { if (closing.current) clearTimeout(closing.current); }}
              onPress={() => pick(name)}
            >
              <Text style={[s.rowText, name === text ? s.rowTextOn : null]}>{name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {open && matches.length === 0 && text.trim() ? (
        <Text style={s.none}>{t('cityNoMatch')}</Text>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { width: '100%', marginBottom: 12 },
  input: {
    width: '100%', borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, color: theme.ink, fontSize: 15,
    paddingHorizontal: 16, paddingVertical: 14,
  },
  inputOn: { borderColor: theme.brand, borderWidth: 2 },
  inputBad: { borderColor: theme.red },
  list: {
    maxHeight: 190, borderWidth: 1, borderColor: theme.line, borderRadius: 10,
    backgroundColor: theme.card, marginTop: 6,
  },
  row: { paddingHorizontal: 14, paddingVertical: 12 },
  rowOn: { backgroundColor: theme.brandTint },
  rowText: { fontSize: 15, color: theme.ink },
  rowTextOn: { fontWeight: '700', color: theme.brand },
  none: { fontSize: 13, color: theme.muted, marginTop: 6 },
});
