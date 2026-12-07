import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet,
  Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import ConfirmBar from './ConfirmBar';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import { POST_EDGE, pickPicture, refusalOf } from '../lib/pickMedia';
import { dayStamp, reRead, settleAsk, type Ask } from '../lib/wallet';
import useKeyboardBand from '../lib/useKeyboardBand';

/**
 * Asking for an approved purchase back, on the sheet the site opens for it. The whole
 * point is the sentence under the button: sending it locks those coins, so a refund
 * cannot be spent twice while the desk is still deciding. The lock is written with the
 * submission rather than on the tap that opened this sheet, because a form abandoned
 * halfway would otherwise leave money frozen with no record of why.
 */

interface Props {
  request: Ask;
  onClose: () => void;
  onToast: (message: string) => void;
}

export default function RefundForm({ request, onClose, onToast }: Props) {
  const { me, theme, t } = useApp();
  const insets = useSafeAreaInsets();
  const { pad, foot, onLayout } = useKeyboardBand();
  const [shot, setShot] = useState('');
  const [reference, setReference] = useState(request.reference || '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const [shooting, setShooting] = useState(false);
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(rise, {
      toValue: 1, duration: 240, easing: Easing.bezier(0.2, 0.9, 0.3, 1), useNativeDriver: true,
    }).start();
  }, [rise]);

  /** The file box the site's own input opens, which on a phone is the library. */
  const pick = async () => {
    if (shooting) return;
    setShooting(true);
    setError('');
    try {
      const out = await pickPicture(POST_EDGE, 'refund');
      if (out) setShot(out.url);
    } catch (err) {
      setError(refusalOf(err));
    } finally {
      setShooting(false);
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const out = await api.post<Record<string, any>>(
        `/api/wallet/requests/${request.id}/refund-request/`,
        { screenshot_url: shot, reference: reference.trim(), reason: reason.trim() },
      );
      // The row the server hands back is the request, not the money list's shape: the
      // refund flags are added by the list door. Say what just became true here so the
      // badge flips before the re-read lands.
      settleAsk(String(out?.request?.id ?? request.id), {
        refundRequested: true, refundable: false, locked: request.coins,
      });
      if (me) reRead('asks', String(me.id));
      onClose();
      onToast(t('refundSent'));
    } catch (err) {
      // The sheet stays up with the desk's sentence on it: the reason was already written.
      setError(err instanceof ApiError && err.detail ? err.detail : t('refundFailed'));
      setBusy(false);
    }
  };

  // Submitting this freezes real money, so the bar at the foot of the sheet asks once
  // before the request leaves the device. The sheet stays open underneath: a
  // half-filled form is not something a mis-tap should throw away.
  const submit = () => {
    if (busy) return;
    if (!shot) { setError(t('refundNeedsProof')); return; }
    if (!reason.trim()) { setError(t('refundNeedsReason')); return; }
    setAsk(t('refundConfirm', { n: request.coins }));
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={() => { if (!busy) onClose(); }}>
      <Animated.View
        onLayout={onLayout}
        style={[s.overlay, {
          opacity: rise, backgroundColor: 'rgba(15,20,25,0.4)',
          // The band, not the whole keyboard: a window that already gave up room for the keys
          // reports that room as its gap, and lifting by the key height again is what parked
          // the sheet a hand's width above them.
          paddingBottom: pad + foot,
        }]}
      >
        <Pressable style={s.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <Animated.View
          accessibilityViewIsModal
          style={[s.sheet, {
            backgroundColor: theme.paper,
            transform: [{
              translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [240, 0] }),
            }],
          }]}
        >
          <View style={[s.head, { borderBottomColor: theme.line, backgroundColor: theme.paper }]}>
            <Text allowFontScaling={false} numberOfLines={1} style={[s.headText, { color: theme.ink }]}>
              {t('refundTitle')}
            </Text>
            <Pressable onPress={onClose} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView style={s.scroll} contentContainerStyle={s.form} keyboardShouldPersistTaps="handled">
            <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>
              {t('refundIntro', { n: request.coins, day: dayStamp(request.ts) })}
            </Text>
            <Text allowFontScaling={false} style={[s.hint, s.sum, { color: theme.ink }]}>
              {`${request.coins} ${t('coins')} · NPR ${request.amount} · ${request.method === 'bank' ? t('bankTransfer') : t('qrPay')}`}
            </Text>

            <View style={s.shot}>
              <Text allowFontScaling={false} style={[s.shotLabel, { color: theme.muted }]}>{t('refundProof')}</Text>
              {shot ? (
                <View style={s.shotRow}>
                  <Image
                    source={{ uri: shot }}
                    accessibilityLabel={t('refundProof')}
                    style={[s.preview, { borderColor: theme.line }]}
                    resizeMode="cover"
                    resizeMethod="resize"
                  />
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { setShot(''); setError(''); }}
                    style={({ pressed }) => [s.fileBtn, {
                      borderColor: theme.line, backgroundColor: theme.paper,
                    }, pressed ? { backgroundColor: theme.tint } : null]}
                  >
                    <Text allowFontScaling={false} style={[s.fileText, { color: theme.muted }]}>{t('remove')}</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void pick()}
                  disabled={shooting}
                  style={({ pressed }) => [s.fileBtn, {
                    borderColor: theme.line, backgroundColor: theme.paper,
                  }, pressed ? { backgroundColor: theme.tint } : null]}
                >
                  {shooting
                    ? <ActivityIndicator size="small" color={theme.muted} />
                    : <Text allowFontScaling={false} style={[s.fileText, { color: theme.ink }]}>{t('chooseFile')}</Text>}
                </Pressable>
              )}
            </View>

            <View style={s.field}>
              <Text allowFontScaling={false} style={[s.fieldLabel, { color: theme.muted }]}>{t('refundReference')}</Text>
              <TextInput
                value={reference}
                onChangeText={(next) => { setReference(next); setError(''); }}
                maxLength={60}
                placeholder="TXN-00000"
                placeholderTextColor={theme.muted}
                autoCorrect={false}
                accessibilityLabel={t('refundReference')}
                style={[s.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
              />
            </View>

            <View style={s.field}>
              <Text allowFontScaling={false} style={[s.fieldLabel, { color: theme.muted }]}>{t('refundReason')}</Text>
              <TextInput
                value={reason}
                onChangeText={(next) => { setReason(next); setError(''); }}
                maxLength={240}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                accessibilityLabel={t('refundReason')}
                style={[s.input, s.area, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
              />
            </View>

            {!!error && (
              <Text allowFontScaling={false} style={[s.error, { color: theme.red }]}>{error}</Text>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={submit}
              disabled={busy}
              style={({ pressed }) => [s.submit, {
                backgroundColor: theme.brand,
                opacity: busy ? 0.55 : pressed ? 0.92 : 1,
              }]}
            >
              <Text allowFontScaling={false} style={s.submitText}>
                {`${t('refundSubmit')} · ${request.coins} ${t('coins')}`}
              </Text>
            </Pressable>
            <Text
              allowFontScaling={false}
              style={[s.hint, s.locks, { color: theme.muted, borderTopColor: theme.line }]}
            >
              {t('refundLocks')}
            </Text>
          </ScrollView>
        </Animated.View>

        {!!ask && (
          <ConfirmBar
            text={ask}
            floor={pad + foot + 12}
            onCancel={() => setAsk(null)}
            onYes={() => void send()}
          />
        )}
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  shade: { ...StyleSheet.absoluteFill },
  // .refund-modal at <=560px: a sheet rising from the bottom, 18 across the top corners.
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    maxHeight: '82%',
    overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.24, shadowRadius: 28, shadowOffset: { width: 0, height: -10 },
    elevation: 18,
  },
  head: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10,
    paddingVertical: 15, paddingHorizontal: 16, borderBottomWidth: 1,
  },
  headText: { flex: 1, fontSize: 16, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0 },
  // .refund-modal: 0 16 16 with a 13 gap, the header pulled back out of it.
  form: { padding: 16, gap: 13 },
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
  // .refund-sum
  sum: { fontWeight: '700' },
  // .wallet-shot
  shot: { gap: 6 },
  shotLabel: { fontSize: 12.5, fontWeight: '700' },
  shotRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  // .wallet-shot-preview
  preview: { width: 120, height: 80, borderRadius: 8, borderWidth: 1 },
  fileBtn: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 13 },
  fileText: { fontSize: 13, fontWeight: '600' },
  field: { gap: 6 },
  fieldLabel: { fontSize: 12.5, fontWeight: '700' },
  // 16px: iOS zooms the whole page when a focused control sits under it.
  input: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 11, fontSize: 16 },
  area: { minHeight: 76, paddingTop: 10, paddingBottom: 10, lineHeight: 22 },
  // .wallet-error
  error: { fontSize: 13, fontWeight: '700' },
  // .wallet-submit, stretched by the phone rule.
  submit: { paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  // .refund-lock-note
  locks: { borderTopWidth: 1, paddingTop: 10 },
});
