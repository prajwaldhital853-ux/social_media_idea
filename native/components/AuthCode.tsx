import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useApp } from '../lib/AppContext';
import { dark } from '../lib/theme';

interface AuthCodeProps {
  title: string;
  detail: string;
  /** The address the code went to, shown so it can be checked at a glance. */
  hint?: string;
  /** Epoch ms when the challenge stops working. */
  expiresAt?: number;
  /** Seconds the server holds this address before it will carry another letter. */
  resendIn?: number;
  error?: string;
  busy?: boolean;
  submitLabel?: string;
  resendLabel?: string;
  backLabel?: string;
  onCode: (code: string) => void | Promise<void>;
  /** Answers with the wait the server asked for, so the counter is its number. */
  onResend?: () => number | void | Promise<number | void>;
  onBack?: () => void;
}

/** The hold every code door answers with, if an older server ever leaves it out. */
const HOLD = 120;

const clock = (ms: number) => {
  const left = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
};

const theme = dark;

export default function AuthCode({
  title, detail, hint, expiresAt, resendIn, error, busy,
  submitLabel = 'Confirm', resendLabel = 'Resend code', backLabel = 'Back',
  onCode, onResend, onBack,
}: AuthCodeProps) {
  const { t } = useApp();
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(expiresAt ? expiresAt - Date.now() : 0);
  const [cooldown, setCooldown] = useState(Math.max(0, Math.ceil(resendIn ?? 0)));

  useEffect(() => {
    if (!expiresAt) return;
    setLeft(expiresAt - Date.now());
    const timer = setInterval(() => setLeft(Math.max(0, expiresAt - Date.now())), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  // A send made while this step is already open arms the same counter.
  useEffect(() => {
    const next = Math.ceil(resendIn ?? 0);
    if (next > 0) setCooldown((c) => Math.max(c, next));
  }, [resendIn]);

  /**
   * Counted down rather than read off a deadline, because the phone's own clock is not
   * a witness: an instant here would go away the moment somebody set their time forward.
   * The server holds the real wait and re-arms this counter whenever it refuses.
   */
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown(c => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown > 0]);

  const ask = async () => {
    const held = await onResend?.();
    setCooldown(typeof held === 'number' && held > 0 ? Math.ceil(held) : HOLD);
    setCode('');
  };

  const submit = (value: string) => {
    if (value.length !== 6 || busy) return;
    void onCode(value);
  };

  return (
    <View>
      <Text style={s.title}>{title}</Text>
      <Text style={s.detail}>{detail}</Text>
      {hint ? (
        <View style={s.hintBox}>
          <Text style={s.hint}>{hint}</Text>
        </View>
      ) : null}

      <TextInput
        style={s.codeInput}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        maxLength={6}
        placeholder="000000"
        placeholderTextColor={theme.muted}
        value={code}
        editable={!busy}
        onChangeText={(next) => {
          const digits = next.replace(/\D/g, '').slice(0, 6);
          setCode(digits);
          submit(digits);
        }}
      />

      <Text style={s.meta}>{left > 0 ? `${t('codeExpiresIn')} ${clock(left)}` : t('codeExpired')}</Text>
      {error ? (
        <View style={s.errorBox}>
          <Text style={s.error}>{error}</Text>
        </View>
      ) : null}

      <Pressable
        style={[s.submit, code.length === 6 && !busy ? s.submitOn : null]}
        disabled={code.length !== 6 || busy}
        onPress={() => submit(code)}
      >
        <Text style={[s.submitText, code.length === 6 && !busy ? s.submitTextOn : null]}>
          {busy ? t('checking') : submitLabel}
        </Text>
      </Pressable>

      <View style={s.actions}>
        {onResend ? (
          <Pressable
            disabled={cooldown > 0 || busy}
            onPress={() => { void ask(); }}
          >
            <Text style={[s.link, cooldown > 0 || busy ? s.linkOff : null]}>
              {cooldown > 0 ? `${resendLabel} ${t('resendWait', { time: clock(cooldown * 1000) })}` : resendLabel}
            </Text>
          </Pressable>
        ) : null}
        {onBack ? (
          <Pressable onPress={onBack}>
            <Text style={s.link}>{backLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '800', color: theme.ink, marginBottom: 8, textAlign: 'center' },
  detail: { fontSize: 14, color: theme.muted, textAlign: 'center', marginBottom: 10 },
  hintBox: { backgroundColor: theme.tint, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8, alignSelf: 'center', marginBottom: 12 },
  hint: { fontSize: 13, fontWeight: '600', color: theme.ink },
  codeInput: {
    borderWidth: 1, borderColor: theme.line, borderRadius: 4, backgroundColor: theme.paper,
    color: theme.ink, fontSize: 22, fontWeight: '800', letterSpacing: 10, textAlign: 'center',
    paddingVertical: 14, marginBottom: 10,
  },
  meta: { fontSize: 13, color: theme.muted, textAlign: 'center', marginBottom: 10 },
  errorBox: {
    backgroundColor: 'rgba(228,1,4,0.08)', borderColor: 'rgba(228,1,4,0.3)', borderWidth: 1,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 12,
  },
  error: { fontSize: 13, color: theme.red },
  submit: {
    borderRadius: 9999, paddingVertical: 14, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.surface, marginTop: 8,
  },
  submitOn: { backgroundColor: theme.ink },
  submitText: { fontSize: 15, fontWeight: '700', color: theme.muted },
  submitTextOn: { color: theme.paper },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 20, marginTop: 16 },
  link: { fontSize: 14, color: theme.brand },
  linkOff: { color: theme.muted },
});
