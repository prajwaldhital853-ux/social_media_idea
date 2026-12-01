import React, { useState } from 'react';
import {
  Image, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import AuthCode from '../components/AuthCode';
import { useApp, type SignupPayload } from '../lib/AppContext';
import { dark as theme } from '../lib/theme';
import { findCity, suggestCities } from '../lib/cities';

const ageFromDob = (dob: string): number => {
  if (!dob) return 0;
  const b = new Date(dob);
  if (isNaN(b.getTime())) return 0;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) a--;
  return a;
};

interface CodeStep {
  challenge: string;
  expiresAt?: number;
}

export default function SignupScreen() {
  const { t, signUp, confirmOtp, resendOtp } = useApp();
  const router = useRouter();
  // A Google handoff arrives as route params from the login screen: the email,
  // the name and the server's ticket, which stands in for a password on signup.
  const params = useLocalSearchParams<{ email?: string; name?: string; ticket?: string }>();
  const prefill = params.ticket && params.email
    ? { email: String(params.email), name: String(params.name || ''), ticket: String(params.ticket) }
    : null;

  const [name, setName] = useState(prefill?.name || '');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState(prefill?.email || '');
  const [password, setPassword] = useState('');
  const [dob, setDob] = useState('');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [ageOk, setAgeOk] = useState(false);
  const [legalOk, setLegalOk] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<CodeStep | null>(null);
  const [toast, setToast] = useState('');
  const [focusField, setFocusField] = useState('');

  const done = (nameValue: string) => {
    setToast(t('welcome', { name: nameValue }));
    setTimeout(() => router.replace('/feed'), 900);
  };

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return setError(t('fullName'));
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return setError(t('e_user'));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError(t('e_email'));
    if (!prefill && password.length < 10) return setError(t('e_pass'));
    if (!dob || ageFromDob(dob) < 13) return setError(t('e_dob13'));
    // The city is what promotion targeting reads. A blank box is not "everywhere",
    // it is invisible, so it is asked for here. A name the city book does not know
    // is invisible the same way, which is why the box only hands over a place from
    // the list.
    if (!findCity(city)) return setError(city.trim() ? t('cityFromList') : t('e_city'));
    if (!ageOk) return setError(t('e_age'));
    if (!legalOk) return setError(t('e_legal'));
    setError('');
    setBusy(true);
    const payload: SignupPayload = {
      username,
      email,
      password: prefill ? '' : password,
      name: trimmed,
      dob,
      country: 'Nepal',
      province: province.trim() || undefined,
      city: findCity(city),
      ticket: prefill?.ticket,
    };
    signUp(payload)
      .then((res) => {
        if (res.ok && res.user) return done(res.user.name || res.user.username || '');
        if (res.ok && res.challenge) {
          setCode({ challenge: res.challenge, expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined });
          return;
        }
        setError(res.detail || t('e_email'));
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  const confirmCode = (value: string) => {
    if (!code) return;
    setBusy(true);
    confirmOtp(code.challenge, value)
      .then((res) => {
        if (res.ok && res.user) return done(res.user.name || res.user.username || '');
        setError(res.detail || t('wrongCode'));
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  const resend = () => {
    if (!code) return;
    setBusy(true);
    resendOtp(code.challenge)
      .then((res) => {
        if (res.error) return setError(res.error);
        setCode({
          challenge: res.challenge || code.challenge,
          expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
        });
        setError('');
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  const suggestions = suggestCities(city);
  const fields: Array<{ key: string; label: string; value: string; set: (v: string) => void; placeholder?: string; secure?: boolean; readOnly?: boolean }> = [
    { key: 'name', label: `${t('fullName')} *`, value: name, set: setName, placeholder: t('fullName') },
    { key: 'username', label: `${t('username')} *`, value: username, set: (v) => setUsername(v.replace(/\s+/g, '_')), placeholder: 'sita_k' },
    { key: 'email', label: `${t('email')} *`, value: email, set: setEmail, placeholder: 'you@example.com', readOnly: !!prefill },
    ...(prefill ? [] : [{ key: 'password', label: `${t('password')} *`, value: password, set: setPassword, placeholder: '••••••••', secure: true }]),
    { key: 'dob', label: `${t('dob')} *`, value: dob, set: setDob, placeholder: 'YYYY-MM-DD' },
    { key: 'country', label: `${t('country')} *`, value: 'Nepal', set: () => undefined, readOnly: true },
    { key: 'province', label: `${t('province')} (${t('optional')})`, value: province, set: setProvince, placeholder: t('province') },
    { key: 'city', label: t('cityRequired'), value: city, set: setCity, placeholder: t('cityPick') },
  ];

  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <View style={s.content}>
            <Image source={require('../assets/splash-icon.png')} style={s.brand} resizeMode="contain" />
            <Text style={s.title}>{t('signupTitle')}</Text>
            <Text style={s.sub}>{t('signupSub')}</Text>

            {code ? (
              <View style={{ width: '100%' }}>
                <AuthCode
                  title={t('codeTitle')}
                  detail={t('codeVerifyDetail', { email })}
                  hint={t('codeSentTo', { email })}
                  expiresAt={code.expiresAt}
                  error={error}
                  busy={busy}
                  submitLabel={t('confirm')}
                  resendLabel={t('resendCode')}
                  backLabel={t('back')}
                  onCode={confirmCode}
                  onResend={resend}
                  onBack={() => { setCode(null); setError(''); }}
                />
              </View>
            ) : (
              <View style={{ width: '100%' }}>
                {fields.map((f) => (
                  <View key={f.key}>
                    <Text style={s.label}>{f.label}</Text>
                    <TextInput
                      style={[s.input, focusField === f.key ? s.inputFocus : null, f.readOnly ? s.inputStatic : null]}
                      value={f.value}
                      onChangeText={f.set}
                      placeholder={f.placeholder}
                      placeholderTextColor={theme.muted}
                      secureTextEntry={f.secure}
                      editable={!f.readOnly}
                      autoCapitalize="none"
                      keyboardType={f.key === 'email' ? 'email-address' : 'default'}
                      onFocus={() => setFocusField(f.key)}
                      onBlur={() => setFocusField('')}
                    />
                    {f.key === 'city' && suggestions.length > 0 ? (
                      <View style={s.chips}>
                        {suggestions.map((c) => (
                          <Pressable key={c} style={s.chip} onPress={() => setCity(c)}>
                            <Text style={s.chipText}>{c}</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                ))}

                <Pressable style={s.tickRow} onPress={() => setAgeOk(!ageOk)}>
                  <View style={[s.tickBox, ageOk ? s.tickOn : null]}>
                    {ageOk ? <Text style={s.tickMark}>✓</Text> : null}
                  </View>
                  <Text style={s.tickLabel}>{t('ageConfirm')}</Text>
                </Pressable>
                <Pressable style={s.tickRow} onPress={() => setLegalOk(!legalOk)}>
                  <View style={[s.tickBox, legalOk ? s.tickOn : null]}>
                    {legalOk ? <Text style={s.tickMark}>✓</Text> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.tickLabel}>{t('legalTick')}</Text>
                    <View style={s.legalInline}>
                      <Text style={s.link} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'terms' } })}>{t('terms')}</Text>
                      <Text style={s.link} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'user-policy' } })}>{t('userPolicy')}</Text>
                      <Text style={s.link} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'privacy' } })}>{t('privacy')}</Text>
                      <Text style={s.link} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'cookies' } })}>{t('cookies')}</Text>
                    </View>
                  </View>
                </Pressable>

                {error ? (
                  <View style={s.errorBox}><Text style={s.error}>{error}</Text></View>
                ) : null}
                <Pressable style={[s.submit, !busy ? s.submitOn : null]} disabled={busy} onPress={submit}>
                  <Text style={[s.submitText, !busy ? s.submitTextOn : null]}>
                    {busy ? t('checking') : t('signup')}
                  </Text>
                </Pressable>
              </View>
            )}

            <Text style={s.footer}>
              {t('haveAccount')}{' '}
              <Text style={s.link} onPress={() => router.push('/')}>{t('signIn')}</Text>
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {toast ? (
        <View style={s.toast}>
          <Text style={s.toastText}>{toast}</Text>
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { flexGrow: 1, paddingVertical: 32, paddingHorizontal: 20, alignItems: 'center' },
  content: { width: '100%', maxWidth: 540 },
  brand: { width: 230, height: 56, alignSelf: 'center', marginBottom: 20 },
  title: { fontSize: 30, fontWeight: '800', color: theme.ink, marginBottom: 8, textAlign: 'center' },
  sub: { fontSize: 14, color: theme.muted, marginBottom: 24, textAlign: 'center' },
  label: { fontSize: 12, fontWeight: '700', color: theme.muted, marginBottom: 6 },
  input: {
    width: '100%', borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, color: theme.ink, fontSize: 15,
    paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12,
  },
  inputFocus: { borderColor: theme.brand, borderWidth: 2 },
  inputStatic: { color: theme.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: {
    backgroundColor: theme.tint, borderColor: theme.line, borderWidth: 1,
    borderRadius: 9999, paddingHorizontal: 12, paddingVertical: 6,
  },
  chipText: { fontSize: 13, color: theme.ink },
  tickRow: { flexDirection: 'row', gap: 10, marginTop: 6, marginBottom: 10, alignItems: 'flex-start' },
  tickBox: {
    width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: theme.line,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },
  tickOn: { backgroundColor: theme.brand, borderColor: theme.brand },
  tickMark: { fontSize: 12, color: '#FFFFFF', fontWeight: '800' },
  tickLabel: { fontSize: 13, color: theme.ink, flex: 1 },
  legalInline: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 4, marginTop: 4 },
  errorBox: {
    backgroundColor: 'rgba(228,1,4,0.08)', borderColor: 'rgba(228,1,4,0.3)', borderWidth: 1,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginTop: 8, marginBottom: 12,
  },
  error: { fontSize: 13, color: theme.red },
  submit: {
    width: '100%', borderRadius: 9999, paddingVertical: 14, alignItems: 'center',
    justifyContent: 'center', backgroundColor: theme.surface, marginTop: 8,
  },
  submitOn: { backgroundColor: theme.ink },
  submitText: { fontSize: 15, fontWeight: '700', color: theme.muted },
  submitTextOn: { color: theme.paper },
  footer: { marginTop: 16, fontSize: 14, color: theme.muted, textAlign: 'center' },
  link: { fontSize: 14, color: theme.brand },
  toast: {
    position: 'absolute', bottom: 48, alignSelf: 'center', maxWidth: '86%',
    backgroundColor: 'rgba(16,17,20,0.95)', borderRadius: 9999,
    paddingHorizontal: 16, paddingVertical: 10,
  },
  toastText: { fontSize: 13, color: '#F2F3F4' },
});
