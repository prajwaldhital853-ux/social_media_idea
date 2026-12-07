import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import WalletShell, { Section, Skels, useWalletToast } from '../../../components/WalletShell';
import { useApp } from '../../../lib/AppContext';
import { ApiError, api } from '../../../lib/api';
import { useConfirm } from '../../../lib/ConfirmHost';
import { ago } from '../../../lib/feed';
import { MAX_STILL_MB, POST_EDGE, pickPicture, refusalOf } from '../../../lib/pickMedia';
import { reRead } from '../../../lib/wallet';

/**
 * Answering the desk's "we need more proof", on the purchase that is already open, from
 * `app/wallet/proof/[id]/page.tsx`. This is deliberately not the buy-again form: a second
 * request would be a second payment for the same coins, and the desk would be left holding
 * two rows for one transfer. Uploading here replaces the screenshot on the row the admin is
 * already reading.
 */

interface Ask {
  request: {
    id: number | string;
    coins: number;
    amount: string | number;
    method: string;
    reference: string;
    status: string;
    created_at: string;
  };
  asked: boolean;
  reason: string;
  asked_at: string | null;
}

export default function CoinProofResubmitPage() {
  const params = useLocalSearchParams();
  const router = useRouter();
  const { booted, lang, me, theme, t, featureLock } = useApp();
  const confirm = useConfirm();
  const { toast, say, close } = useWalletToast();
  const walletOff = featureLock('wallet');
  const id = String(params.id || '');
  const [ask, setAsk] = useState<Ask | null>(null);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');
  const [screenshot, setScreenshot] = useState('');
  const [busy, setBusy] = useState(true);
  const [shooting, setShooting] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const row = await api.get<Ask>(`/api/wallet/requests/${id}/proof/`);
      setAsk(row);
      setReference(row.request?.reference || '');
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : 'That request could not be opened.');
    } finally {
      setBusy(false);
    }
  }, [id]);

  // The door names the person who is asking, so the read waits for the seat the way the
  // site's waits for `ready`.
  useEffect(() => {
    if (!booted || !me) return;
    if (id) void load();
  }, [booted, id, load, me]);

  const pick = async () => {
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
      await api.post(`/api/wallet/requests/${id}/proof/`, {
        screenshot_url: screenshot, reference: reference.trim(),
      });
      // The purchase the desk is reading changed shape, so the list that shows it is read
      // again rather than patched by hand.
      if (me) reRead('asks', String(me.id));
      // The sentence belongs to the page the reader lands on, since this one is left.
      setTimeout(() => router.push({
        pathname: '/wallet', params: { flashed: t('proofSent') },
      } as never), 0);
    } catch (err) {
      setError(err instanceof ApiError && err.detail
        ? err.detail
        : 'The proof could not be sent.');
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (walletOff) { say(walletOff.msg); return; }
    if (!screenshot) { setError(t('proofShotRequired')); return; }
    confirm.ask(t('proofSendConfirm'), () => void send(), 16);
  };

  const row = ask?.request;
  const reading = (busy || shooting) && !ask && !error;

  return (
    <WalletShell active="proof" toast={toast} onToastClose={close}>
      <Section
        title={t('proofAskTitle')}
        note={t('wallet')}
        onNote={() => router.push('/wallet')}
      >
        {reading ? <Skels /> : error ? (
          <>
            <Text allowFontScaling={false} style={[s.error, { color: theme.red }]}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void load()}
              disabled={busy}
              style={({ pressed }) => [s.ghost, {
                borderColor: theme.line,
              }, pressed ? { backgroundColor: theme.tint } : null]}
            >
              <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('retry')}</Text>
            </Pressable>
          </>
        ) : !ask || !row || !ask.asked ? (
          <Text allowFontScaling={false} style={[s.empty, { color: theme.muted }]}>{t('proofNone')}</Text>
        ) : (
          <>
            {/* The desk's own red plate: the same one the wallet's foot says it is. */}
            <View style={s.banner} accessibilityRole="alert">
              <Text allowFontScaling={false} style={s.bannerText}>{t('proofNeeded')}</Text>
              {!!ask.reason && (
                <Text allowFontScaling={false} style={s.bannerReason}>{ask.reason}</Text>
              )}
            </View>

            <View>
              {[
                { key: 'coins', label: t('coins'), value: String(row.coins), mono: false },
                { key: 'amount', label: t('amount'), value: `NPR ${row.amount}`, mono: true },
                { key: 'method', label: t('method'), value: row.method === 'bank' ? t('bankTransfer') : t('qrPay'), mono: false },
                {
                  key: 'waited',
                  label: t('pendingRequests'),
                  value: ago(new Date(row.created_at).getTime(), lang === 'ne' ? 'ne' : 'en'),
                  mono: false,
                },
              ].map((fact, i) => (
                <View
                  key={fact.key}
                  style={[s.fact, i < 3 ? { borderBottomColor: theme.line } : null]}
                >
                  <Text allowFontScaling={false} style={[s.factLabel, { color: theme.muted }]}>{fact.label}</Text>
                  <Text
                    allowFontScaling={false}
                    numberOfLines={1}
                    style={[s.factValue, fact.mono ? s.mono : null, { color: theme.ink }]}
                  >
                    {fact.value}
                  </Text>
                </View>
              ))}
            </View>

            <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('proofAskSub')}</Text>

            <View style={s.form}>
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
                <Text allowFontScaling={false} style={[s.shotLabel, { color: theme.muted }]}>{t('screenshot')}</Text>
                {screenshot ? (
                  <View style={s.shotRow}>
                    <Image
                      source={{ uri: screenshot }}
                      accessibilityLabel={t('screenshot')}
                      resizeMode="cover"
                      resizeMethod="resize"
                      style={[s.preview, { borderColor: theme.line }]}
                    />
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => { setScreenshot(''); setError(''); }}
                      style={({ pressed }) => [s.pick, {
                        borderColor: theme.line, backgroundColor: theme.paper,
                      }, pressed ? { backgroundColor: theme.tint } : null]}
                    >
                      <Text allowFontScaling={false} style={[s.pickText, { color: theme.muted }]}>{t('remove')}</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void pick()}
                    disabled={shooting}
                    style={({ pressed }) => [s.pick, {
                      borderColor: theme.line, backgroundColor: theme.paper,
                    }, pressed ? { backgroundColor: theme.tint } : null]}
                  >
                    {shooting
                      ? <ActivityIndicator size="small" color={theme.muted} />
                      : <Text allowFontScaling={false} style={[s.pickText, { color: theme.ink }]}>{t('chooseFile')}</Text>}
                  </Pressable>
                )}
              </View>

              {!!error && <Text allowFontScaling={false} style={[s.error, { color: theme.red }]}>{error}</Text>}

              {!!walletOff && (
                <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{walletOff.msg}</Text>
              )}

              <Pressable
                accessibilityRole="button"
                onPress={submit}
                disabled={busy}
                style={({ pressed }) => [s.submit, {
                  backgroundColor: theme.brand,
                  opacity: busy || walletOff ? 0.55 : pressed ? 0.92 : 1,
                }]}
              >
                <Text allowFontScaling={false} style={s.submitText}>{t('uploadProof')}</Text>
              </Pressable>
            </View>
          </>
        )}
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-empty
  empty: { fontSize: 13.5, lineHeight: 20 },
  // .wallet-error
  error: { fontSize: 13, fontWeight: '700' },
  // .ghost-btn
  ghost: {
    alignSelf: 'flex-start', borderWidth: 1, borderRadius: 9,
    paddingVertical: 8, paddingHorizontal: 14,
  },
  ghostText: { fontSize: 13, fontWeight: '700' },

  // .notice-banner
  banner: {
    paddingVertical: 13, paddingHorizontal: 16, borderRadius: 12, backgroundColor: '#C62828', gap: 3,
  },
  bannerText: { color: '#FFFFFF', fontSize: 14, lineHeight: 20, fontWeight: '500' },
  bannerReason: { color: 'rgba(255,255,255,0.85)', fontSize: 12, lineHeight: 17 },

  // .wallet-bank
  fact: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
    paddingVertical: 10, borderBottomWidth: 1,
  },
  factLabel: { fontSize: 12.5, flexShrink: 0 },
  factValue: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
  mono: { letterSpacing: 0.28 },

  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
  // .wallet-form
  form: { gap: 14 },
  field: { gap: 6 },
  fieldLabel: { fontSize: 12.5, fontWeight: '700' },
  shot: { gap: 6 },
  shotLabel: { fontSize: 12.5, fontWeight: '700' },
  shotRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  preview: { width: 120, height: 80, borderRadius: 8, borderWidth: 1 },
  pick: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 13 },
  pickText: { fontSize: 13, fontWeight: '600' },
  // .wallet-field: 16 so iOS leaves the box alone instead of zooming the page.
  input: { borderWidth: 1, borderRadius: 9, paddingVertical: 9, paddingHorizontal: 11, fontSize: 16 },
  // .wallet-submit, stretched by the phone rule.
  submit: { paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  submitText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
