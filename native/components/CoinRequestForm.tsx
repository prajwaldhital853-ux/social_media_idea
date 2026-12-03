import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Image, Keyboard, Linking, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import Icon from './Icon';
import DemoQr from './DemoQr';
import { useApp } from '../lib/AppContext';
import { API_BASE, ApiError, api } from '../lib/api';
import { useConfirm } from '../lib/ConfirmHost';
import { MAX_STILL_MB, POST_EDGE, pickPicture, refusalOf } from '../lib/pickMedia';
import { askRows, coinConfig, mapAsk, rememberAsk, useWallet, type Ask } from '../lib/wallet';

/**
 * The coin request, once per payment door, taken field for field from
 * `components/CoinRequestForm.tsx`. The two pages differ only in which detail the buyer
 * copies, so the amount, the reference and the proof of payment live here. The desk's own
 * floor is what limits the shortcuts on offer, and a request that is already waiting is
 * answered with a toast rather than a second ticket.
 */

const PRESETS = [50, 100, 200, 500, 1000];
const CEILING = 10000;

interface Props {
  method: 'bank' | 'qr';
  onToast: (message: string) => void;
}

export default function CoinRequestForm({ method, onToast }: Props) {
  const { me, theme, t, featureLock } = useApp();
  const router = useRouter();
  const walletOff = featureLock('wallet');
  const [coins, setCoins] = useState(100);
  // The floor is a rule for the order, not for the typing. Clamping on every keystroke
  // rewrote "2" on the way to "250" back into the desk's minimum, so the box could only
  // ever be clicked, never written in.
  const [coinsText, setCoinsText] = useState('100');
  const [reference, setReference] = useState('');
  const [screenshot, setScreenshot] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [shooting, setShooting] = useState(false);
  const confirm = useConfirm();
  // The floor, the rate and the queue all move under this form: the desk's terms land
  // after /api/meta/ answers, and a request already waiting is what decides whether a
  // second one may be filed at all.
  useWallet();

  const config = coinConfig();
  const price = config.price;
  const floor = config.floor;
  const amount = coins * price;
  // One order in the queue per person. The desk reads a receipt against the request it
  // arrived with, so a second one while the first is unanswered only doubles what the
  // seat has to judge — and an open ask for proof is settled on that request, not here.
  const waiting: Ask | undefined = askRows().find(r => r.status === 'pending');
  // The desk's floor decides which shortcuts are worth showing: a minimum of 250 hides
  // every preset under it instead of letting one be clicked and bounced by the door.
  const presets = PRESETS.filter(value => value >= floor);
  const choices = presets.length > 0 ? presets : [floor];

  const applyCoins = (value: number) => {
    setCoins(value);
    setCoinsText(String(value));
  };
  // Leaving the field is where a written number becomes an order figure: too small goes
  // up to the floor, too large comes down to the ceiling. Nothing is rewritten while the
  // hand is still in the box.
  const settleCoins = () => {
    const picked = Math.round(Number(coinsText) || 0);
    applyCoins(Math.max(floor, Math.min(CEILING, picked)));
  };

  // The desk's floor can arrive after this form rendered (the seed says 100 until
  // /api/meta/ answers), so a pick made in that window is re-clamped.
  useEffect(() => {
    if (coins < floor) applyCoins(floor);
  }, [floor]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      onToast(t('linkCopied'));
    } catch {
      onToast(value);
    }
  };

  /** The site's file box, which on a phone is the library. A receipt PDF has no door here. */
  const pickShot = async () => {
    if (shooting) return;
    setShooting(true);
    setError('');
    try {
      const out = await pickPicture(POST_EDGE, 'payment', MAX_STILL_MB);
      if (out) setScreenshot(out.url);
    } catch (err) {
      setError(refusalOf(err));
    } finally {
      setShooting(false);
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const row = await api.post<Record<string, any>>('/api/wallet/requests/', {
        coins, amount, method, reference: reference.trim(), screenshot_url: screenshot || '',
        // The app has no PDF door yet (expo-document-picker is not in the bundle), so the
        // receipt stays optional here exactly as it is optional at the desk.
        pdf_url: '',
      });
      // The request the server just accepted IS the answer: it goes at the head of the
      // list the Requests screen reads instead of making the reader watch a skeleton.
      rememberAsk(mapAsk(row));
      Keyboard.dismiss();
      // The words belong to the page the reader lands on: this screen is gone by the time
      // the sentence would have been read, and the site's bar outlives the change of page.
      setTimeout(() => router.push({
        pathname: '/wallet/requests', params: { flashed: t('requestSent') },
      } as never), 0);
    } catch (err) {
      setError(err instanceof ApiError && err.detail
        ? err.detail
        : 'The request could not be sent.');
      setBusy(false);
    }
  };

  // Sending this tells the desk money left your own bank session, so the bar at the foot
  // of the screen repeats the number back before it goes. A request bounced for a wrong
  // reference is a second ticket the seat has to explain.
  const submit = () => {
    if (busy) return;
    if (walletOff) { onToast(walletOff.msg); return; }
    const picked = Math.round(Number(coinsText) || 0);
    if (picked < floor || picked > CEILING) {
      applyCoins(Math.max(floor, Math.min(CEILING, picked)));
      setError(t('coinRange', { n: floor, m: CEILING }));
      return;
    }
    if (!reference.trim()) { setError(t('referenceNeeded')); return; }
    if (waiting) {
      onToast(waiting.proofAsked ? t('coinProofFirst') : t('coinWaiting'));
      return;
    }
    // The wallet screens have no bar of their own, so the question sits just above the
    // safe area instead of clearing one.
    confirm.ask(t('coinSendConfirm', { n: coins, a: amount }), () => void send(), 16);
  };

  return (
    <View style={s.form}>
      <View style={s.field}>
        <Text allowFontScaling={false} style={[s.label, { color: theme.muted }]}>{t('chooseCoins')}</Text>
        <View style={s.amounts}>
          {choices.map(value => {
            const on = coins === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => applyCoins(value)}
                style={({ pressed }) => [s.amount, {
                  borderColor: on ? theme.brand : theme.line,
                  backgroundColor: on ? theme.brandTint : pressed ? theme.tint : theme.paper,
                }]}
              >
                <Text allowFontScaling={false} style={[s.amountText, { color: on ? theme.brand : theme.ink }]}>
                  {value}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={s.inline}>
          <Text allowFontScaling={false} style={[s.inlineLabel, { color: theme.muted }]}>{t('coins')}</Text>
          <TextInput
            value={coinsText}
            onChangeText={(raw) => {
              const n = Math.round(Number(raw));
              setCoinsText(raw);
              setError('');
              if (raw !== '' && Number.isFinite(n) && n >= floor && n <= CEILING) setCoins(n);
            }}
            onBlur={settleCoins}
            keyboardType="number-pad"
            maxLength={6}
            accessibilityLabel={t('chooseCoins')}
            style={[s.inlineInput, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
          />
        </View>
      </View>

      <View style={[s.line, { borderTopColor: theme.line, borderBottomColor: theme.line }]}>
        <Text allowFontScaling={false} style={[s.lineText, { color: theme.muted }]}>{t('coinRate', { n: price })}</Text>
        <Text allowFontScaling={false} style={[s.lineNum, { color: theme.ink }]}>
          {`${t('amount')}: NPR ${amount}`}
        </Text>
      </View>

      {method === 'bank' ? (
        <View>
          {[
            { key: 'bank', label: t('bankTransfer'), value: config.bankName, mono: false, copyable: false },
            { key: 'account', label: t('accountNumber'), value: config.bankAccount, mono: true, copyable: true },
            { key: 'holder', label: t('accountHolder'), value: config.bankHolder, mono: false, copyable: false },
            { key: 'amount', label: t('amount'), value: `NPR ${amount}`, mono: true, copyable: false },
          ].map((row, i) => (
            <View
              key={row.key}
              style={[s.bankRow, i < 3 ? { borderBottomColor: theme.line } : null]}
            >
              <Text allowFontScaling={false} style={[s.bankLabel, { color: theme.muted }]}>{row.label}</Text>
              <View style={s.bankValue}>
                <Text
                  allowFontScaling={false}
                  numberOfLines={1}
                  style={[s.bankText, row.mono ? s.mono : null, { color: theme.ink }]}
                >
                  {row.value}
                </Text>
                {row.copyable && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void copy(row.value)}
                    style={({ pressed }) => [s.copy, { borderColor: theme.line }, pressed ? { backgroundColor: theme.tint } : null]}
                  >
                    <Icon name="share" size={13} color={theme.muted} />
                    <Text allowFontScaling={false} style={[s.copyText, { color: theme.muted }]}>{t('copy')}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={s.qrRow}>
          {config.qrImage ? (
            <Image
              source={{ uri: config.qrImage }}
              accessibilityLabel={t('qrPay')}
              resizeMode="contain"
              style={[s.qrImage, { borderColor: theme.line }]}
            />
          ) : (
            <DemoQr seed={`exposing-pay-${me?.id ?? ''}-${coins}`} />
          )}
          <View style={s.qrCopy}>
            <Text allowFontScaling={false} style={[s.qrTitle, { color: theme.ink }]}>
              {config.qrImage ? t('qrPay') : t('demoQr')}
            </Text>
            <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('scanHint')}</Text>
            <Text allowFontScaling={false} style={[s.hint, s.mono, { color: theme.muted }]}>
              {`NPR ${amount}`}
            </Text>
          </View>
        </View>
      )}

      <View style={s.field}>
        <Text allowFontScaling={false} style={[s.fieldLabel, { color: theme.muted }]}>{t('reference')}</Text>
        <TextInput
          value={reference}
          onChangeText={(next) => { setReference(next); setError(''); }}
          maxLength={60}
          placeholder="TXN-00000"
          placeholderTextColor={theme.muted}
          autoCorrect={false}
          accessibilityLabel={t('reference')}
          style={[s.input, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
        />
      </View>

      <View style={s.shot}>
        <Text allowFontScaling={false} style={[s.shotLabel, { color: theme.muted }]}>
          {`${t('screenshot')} (${t('optional')})`}
        </Text>
        {screenshot ? (
          <View style={s.shotRow}>
            <Image
              source={{ uri: screenshot }}
              accessibilityLabel={t('screenshot')}
              resizeMode="cover"
              style={[s.preview, { borderColor: theme.line }]}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => { setScreenshot(''); setError(''); }}
              style={({ pressed }) => [s.pickBtn, {
                borderColor: theme.line, backgroundColor: theme.paper,
              }, pressed ? { backgroundColor: theme.tint } : null]}
            >
              <Text allowFontScaling={false} style={[s.pickText, { color: theme.muted }]}>{t('remove')}</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => void pickShot()}
            disabled={shooting}
            style={({ pressed }) => [s.pickBtn, {
              borderColor: theme.line, backgroundColor: theme.paper,
            }, pressed ? { backgroundColor: theme.tint } : null]}
          >
            {shooting
              ? <ActivityIndicator size="small" color={theme.muted} />
              : <Text allowFontScaling={false} style={[s.pickText, { color: theme.ink }]}>{t('chooseFile')}</Text>}
          </Pressable>
        )}
      </View>

      <View style={s.shot}>
        <Text allowFontScaling={false} style={[s.shotLabel, { color: theme.muted }]}>
          {`${t('paymentPdf')} (${t('optional')})`}
        </Text>
        <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>
          {t('pdfHint', { n: 2 })}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            onToast(t('opensWeb'));
            Linking.openURL(`${API_BASE}/wallet/${method}`).catch(() => { /* the toast said it */ });
          }}
          style={({ pressed }) => [s.pickBtn, {
            borderColor: theme.line, backgroundColor: theme.paper,
          }, pressed ? { backgroundColor: theme.tint } : null]}
        >
          <Text allowFontScaling={false} style={[s.pickText, { color: theme.ink }]}>{t('chooseFile')}</Text>
        </Pressable>
      </View>

      {!!error && <Text allowFontScaling={false} style={[s.error, { color: theme.red }]}>{error}</Text>}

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
          {`${t('submitRequest')} · ${coins} ${t('coins')}`}
        </Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  // .wallet-form
  form: { gap: 14 },
  field: { gap: 8 },
  // .wallet-label
  label: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.69 },
  amounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  // .wallet-amount
  amount: {
    minWidth: 74, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1,
    alignItems: 'center',
  },
  amountText: { fontSize: 14, fontWeight: '700' },
  // .wallet-inline
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inlineLabel: { fontSize: 12.5 },
  inlineInput: {
    width: 120, borderWidth: 1, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10, fontSize: 14,
  },
  // .wallet-line
  line: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1,
  },
  lineText: { fontSize: 13 },
  lineNum: { fontSize: 15, fontWeight: '700' },
  // .wallet-bank
  bankRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    paddingVertical: 10, borderBottomWidth: 1,
  },
  bankLabel: { fontSize: 12.5, flexShrink: 0 },
  bankValue: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  bankText: { fontSize: 14, fontWeight: '600' },
  mono: { letterSpacing: 0.28 },
  copy: {
    flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 8,
    paddingVertical: 5, paddingHorizontal: 9, flexShrink: 0,
  },
  copyText: { fontSize: 12, fontWeight: '700' },
  // .wallet-qr-row
  qrRow: { flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
  qrImage: {
    width: 148, height: 148, borderRadius: 10, borderWidth: 1, padding: 8,
    backgroundColor: '#FFFFFF', flexShrink: 0,
  },
  qrCopy: { gap: 6, flex: 1, minWidth: 150 },
  qrTitle: { fontSize: 14, fontWeight: '700' },
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
  // .field
  fieldLabel: { fontSize: 12.5, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 11, fontSize: 16 },
  // .wallet-shot
  shot: { gap: 6 },
  shotLabel: { fontSize: 12.5, fontWeight: '700' },
  shotRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  preview: { width: 120, height: 80, borderRadius: 8, borderWidth: 1 },
  pickBtn: { borderWidth: 1, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 13, alignSelf: 'flex-start' },
  pickText: { fontSize: 13, fontWeight: '600' },
  // .wallet-error
  error: { fontSize: 13, fontWeight: '700' },
  // .wallet-submit, stretched by the phone rule.
  submit: { paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
