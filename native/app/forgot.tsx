import React, { useEffect, useState } from 'react';
import {
  Image, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import AuthCode from '../components/AuthCode';
import { useApp } from '../lib/AppContext';
import { dark as theme } from '../lib/theme';

type Step = 'ask' | 'code' | 'new' | 'done';

/** 1:58. Both clocks on this screen are minutes and seconds. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function ForgotScreen() {
  const { t, requestReset, verifyReset, confirmReset, resendOtp } = useApp();
  const router = useRouter();
  const [step, setStep] = useState<Step>('ask');
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState('');
  const [ticket, setTicket] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(0);
  const [focusField, setFocusField] = useState('');

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const resendLeft = resendAt > now ? Math.ceil((resendAt - now) / 1000) : 0;
  const expiresLeft = expiresAt > now ? Math.ceil((expiresAt - now) / 1000) : 0;

  const send = () => {
    const value = email.trim();
    if (!value) return setError(t('needEmail'));
    if (!value.includes('@')) return setError(t('needEmailAt'));
    setError('');
    setNotice('');
    setBusy(true);
    requestReset(value.toLowerCase())
      .then((res) => {
        if (res.error) return setError(res.error);
        // The letter is the same whether or not an account stands behind the
        // address, so the screen says that much and nothing more.
        setNotice(t('resetSent'));
        if (!res.challenge) return;
        setChallenge(res.challenge);
        setExpiresAt(Date.now() + (res.expiresIn || 600) * 1000);
        setResendAt(Date.now() + (res.resendIn || 120) * 1000);
        setStep('code');
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  const resend = () => {
    if (!challenge || resendLeft > 0 || busy) return;
    setBusy(true);
    setError('');
    resendOtp(challenge)
      .then((res) => {
        // The server holds the real wait, so its number wins over this screen's.
        if (res.error) {
          if (res.resendIn) setResendAt(Date.now() + res.resendIn * 1000);
          return setError(res.error);
        }
        if (!res.challenge) return;
        setChallenge(res.challenge);
        setExpiresAt(Date.now() + (res.expiresIn || 600) * 1000);
        setResendAt(Date.now() + (res.resendIn || 120) * 1000);
        setNotice(t('resetResent'));
      })
      .finally(() => setBusy(false));
  };

  const verify = (code: string) => {
    setBusy(true);
    setError('');
    verifyReset(challenge, code)
      .then((res) => {
        if (!res.ok || !res.ticket) {
          return setError(res.attemptsLeft && res.attemptsLeft > 0
            ? `${res.detail || t('wrongCode')} ${t(res.attemptsLeft === 1 ? 'codeTryOne' : 'codeTriesLeft', { n: res.attemptsLeft })}`
            : res.detail || t('wrongCode'));
        }
        // The password box is only drawn once the address has been proved.
        setTicket(res.ticket);
        setNotice(res.detail || t('codeVerified'));
        setStep('new');
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  const apply = () => {
    if (!password) return setError(t('e_nopass'));
    if (password !== again) return setError(t('passwordMismatch'));
    setBusy(true);
    setError('');
    confirmReset(challenge, password, ticket, email.trim())
      .then((res) => {
        if (!res.ok) return setError(res.error || t('e_nopass'));
        setStep('done');
        setNotice(t('resetDone'));
        setError('');
      })
      .catch(() => setError(t('waking')))
      .finally(() => setBusy(false));
  };

  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
          <View style={s.content}>
            <Image source={require('../assets/splash-icon.png')} style={s.brand} resizeMode="contain" />
            <Text style={s.title}>{t('forgotTitle')}</Text>
            {step === 'ask' ? <Text style={s.detail}>{t('forgotDetail')}</Text> : null}

            {step === 'ask' ? (
              <View style={{ width: '100%' }}>
                <TextInput
                  style={[s.input, focusField === 'email' ? s.inputFocus : null]}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  placeholder={t('email')}
                  placeholderTextColor={theme.muted}
                  value={email}
                  onChangeText={setEmail}
                  onFocus={() => setFocusField('email')}
                  onBlur={() => setFocusField('')}
                />
                {error ? (
                  <View style={s.errorBox}><Text style={s.error}>{error}</Text></View>
                ) : null}
                {notice ? (
                  <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
                ) : null}
                <Pressable
                  style={[s.submit, email.trim() && !busy ? s.submitOn : null]}
                  disabled={!email.trim() || busy}
                  onPress={send}
                >
                  <Text style={[s.submitText, email.trim() && !busy ? s.submitTextOn : null]}>
                    {busy ? t('checking') : t('sendCode')}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {step === 'code' ? (
              <View style={{ width: '100%' }}>
                {notice ? (
                  <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
                ) : null}
                <AuthCode
                  title={t('codeTitle')}
                  detail={t('codeDetail')}
                  hint={t('codeSentTo', { email: email.trim() })}
                  expiresAt={expiresAt}
                  error={error}
                  busy={busy}
                  submitLabel={t('confirm')}
                  backLabel={t('backToLogin')}
                  onCode={verify}
                  onBack={() => {
                    setStep('ask'); setChallenge(''); setError(''); setNotice('');
                    setResendAt(0); setExpiresAt(0);
                  }}
                />
                <View style={s.actions}>
                  <Pressable disabled={resendLeft > 0 || busy} onPress={resend}>
                    <Text style={[s.link, resendLeft > 0 || busy ? s.linkOff : null]}>
                      {resendLeft > 0 ? `${t('resendCode')} in ${clock(resendLeft)}` : t('resendCode')}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {step === 'new' ? (
              <View style={{ width: '100%' }}>
                {notice ? (
                  <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
                ) : null}
                <TextInput
                  style={[s.input, focusField === 'p1' ? s.inputFocus : null]}
                  secureTextEntry
                  autoComplete="new-password"
                  placeholder={t('newPassword')}
                  placeholderTextColor={theme.muted}
                  value={password}
                  onChangeText={setPassword}
                  onFocus={() => setFocusField('p1')}
                  onBlur={() => setFocusField('')}
                />
                <TextInput
                  style={[s.input, focusField === 'p2' ? s.inputFocus : null]}
                  secureTextEntry
                  autoComplete="new-password"
                  placeholder={t('confirmPassword')}
                  placeholderTextColor={theme.muted}
                  value={again}
                  onChangeText={setAgain}
                  onFocus={() => setFocusField('p2')}
                  onBlur={() => setFocusField('')}
                />
                {error ? (
                  <View style={s.errorBox}><Text style={s.error}>{error}</Text></View>
                ) : null}
                <Pressable
                  style={[s.submit, password && again && !busy ? s.submitOn : null]}
                  disabled={!password || !again || busy}
                  onPress={apply}
                >
                  <Text style={[s.submitText, password && again && !busy ? s.submitTextOn : null]}>
                    {busy ? t('checking') : t('setPassword')}
                  </Text>
                </Pressable>
                <View style={s.actions}>
                  <Pressable onPress={() => router.replace('/')}>
                    <Text style={s.link}>{t('backToLogin')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {step === 'done' ? (
              <View style={{ width: '100%' }}>
                <Text style={s.doneTitle}>{t('passwordChanged')}</Text>
                <Text style={s.detail}>{notice}</Text>
                <View style={s.actions}>
                  <Pressable onPress={() => router.replace('/')}>
                    <Text style={s.link}>{t('signIn')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            <Text style={s.footer}>
              {t('haveAccount')}{' '}
              <Text style={s.link} onPress={() => router.replace('/')}>{t('signIn')}</Text>
            </Text>

            <View style={s.legalRow}>
              <Text style={s.legalLink} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'privacy' } })}>{t('privacy')}</Text>
              <Text style={s.legalLink} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'terms' } })}>{t('terms')}</Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  content: { width: '100%', maxWidth: 540 },
  brand: { width: 230, height: 56, alignSelf: 'center', marginBottom: 20 },
  title: { fontSize: 30, fontWeight: '800', color: theme.ink, marginBottom: 16, textAlign: 'center' },
  detail: { fontSize: 14, color: theme.muted, textAlign: 'center', marginBottom: 16 },
  input: {
    width: '100%', borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, color: theme.ink, fontSize: 15,
    paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12,
  },
  inputFocus: { borderColor: theme.brand, borderWidth: 2 },
  errorBox: {
    backgroundColor: 'rgba(228,1,4,0.08)', borderColor: 'rgba(228,1,4,0.3)', borderWidth: 1,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 12,
  },
  error: { fontSize: 13, color: theme.red },
  noticeBox: {
    backgroundColor: theme.tint, borderColor: theme.line, borderWidth: 1,
    borderRadius: 4, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 12,
  },
  notice: { fontSize: 13, color: theme.ink },
  submit: {
    width: '100%', borderRadius: 9999, paddingVertical: 14, alignItems: 'center',
    justifyContent: 'center', backgroundColor: theme.surface, marginTop: 8,
  },
  submitOn: { backgroundColor: theme.ink },
  submitText: { fontSize: 15, fontWeight: '700', color: theme.muted },
  submitTextOn: { color: theme.paper },
  actions: { alignItems: 'center', marginTop: 14 },
  link: { fontSize: 14, color: theme.brand },
  linkOff: { color: theme.muted },
  doneTitle: { fontSize: 20, fontWeight: '800', color: theme.ink, marginBottom: 8, textAlign: 'center' },
  footer: { marginTop: 16, fontSize: 14, color: theme.muted, textAlign: 'center' },
  legalRow: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center',
    columnGap: 16, rowGap: 6, marginTop: 18,
  },
  legalLink: { fontSize: 12, color: theme.muted },
});
