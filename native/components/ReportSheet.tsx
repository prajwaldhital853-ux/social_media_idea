import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import useKeyboardBand from '../lib/useKeyboardBand';

const REASONS = ['r_spam', 'r_abuse', 'r_sexual', 'r_violence', 'r_false', 'r_other'] as const;

interface Props {
  targetType: 'post' | 'comment' | 'listing' | 'profile';
  targetId: string;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * The report dialog, opened over the card or the thread it is about. The site's overlay is
 * the band the keys leave (`height: var(--visible-height)`) and centres the card inside it;
 * `useKeyboardBand` measures how much of that band this window gave up itself, so the
 * dialog lifts only by what the keys still cover.
 */
export default function ReportSheet({ targetType, targetId, onClose, onToast }: Props) {
  const { theme, t } = useApp();
  const [reason, setReason] = useState<string>('r_spam');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const { pad, onLayout } = useKeyboardBand();
  const pop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(pop, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [pop]);

  const submit = async () => {
    if (sending) return;
    setSending(true);
    try {
      await api.post('/api/moderation/reports/', {
        target_type: targetType, target_id: targetId, reason, details: note,
      });
      onToast(t('reported'));
      onClose();
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : t('listFailed'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => { if (!sending) onClose(); }}>
      <Animated.View onLayout={onLayout} style={[s.overlay, { opacity: pop, backgroundColor: 'rgba(91,112,131,0.4)', paddingBottom: pad }]}>
        <Pressable style={s.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <Animated.View style={[s.card, { backgroundColor: theme.paper, borderColor: theme.line, opacity: pop }]}>
          <View style={[s.head, { borderBottomColor: theme.line }]}>
            <Text style={[s.headText, { color: theme.ink }]}>{t('reportTitle')}</Text>
            <Pressable onPress={onClose} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>
          <ScrollView style={s.body} contentContainerStyle={[s.form, { paddingBottom: 16 }]} keyboardShouldPersistTaps="handled">
            {REASONS.map((key) => {
              const on = reason === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setReason(key)}
                  style={s.option}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                >
                  <View style={[s.radio, { borderColor: on ? theme.brand : theme.muted }, on ? s.radioOn : null]} />
                  <Text style={[s.optionText, { color: on ? theme.ink : theme.muted }]}>{t(key)}</Text>
                </Pressable>
              );
            })}
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t('notePh')}
              placeholderTextColor={theme.muted}
              multiline
              maxLength={500}
              style={[s.note, { backgroundColor: theme.surface, color: theme.ink, borderColor: theme.line }]}
            />
            <Pressable
              onPress={() => void submit()}
              disabled={sending}
              style={({ pressed }) => [s.submit, { backgroundColor: theme.brand }, pressed ? s.submitPressed : null]}
              accessibilityRole="button"
              accessibilityState={{ disabled: sending, busy: sending }}
            >
              {/* The site's button keeps its words, stays lit and turns a ring while the
                  desk is still deciding — so the tap is never mistaken for nothing. */}
              <Text style={s.submitText}>{sending ? t('sending') : t('sendReport')}</Text>
              {sending && <ActivityIndicator size="small" color="#FFFFFF" />}
            </Pressable>
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  shade: { ...StyleSheet.absoluteFill },
  card: {
    width: '90%', maxWidth: 600, maxHeight: '86%', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 28, shadowOffset: { width: 0, height: 10 }, elevation: 16,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1 },
  headText: { fontSize: 16, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  body: { flexGrow: 0 },
  form: { padding: 16 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2 },
  radioOn: { borderWidth: 5 },
  optionText: { fontSize: 14 },
  note: {
    minHeight: 84, marginTop: 12, borderRadius: 10, borderWidth: 1,
    padding: 12, fontSize: 14, textAlignVertical: 'top',
  },
  submit: { marginTop: 10, borderRadius: 8, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#B63740' },
  submitPressed: { opacity: 0.85 },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
