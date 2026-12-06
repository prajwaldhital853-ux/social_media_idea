import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import AuthCode from '../components/AuthCode';
import AuthScreen, { AuthInput } from '../components/AuthScreen';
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
  // The hold is counted down rather than compared to a deadline: it came from the
  // server, and a phone whose time is set forward would otherwise clear this
  // screen's wait while the server still refused to send.
  const [resendLeft, setResendLeft] = useState(0);
  const [expiresAt, setExpiresAt] = useState(0);

  useEffect(() => {
    if (resendLeft <= 0) return;
    const id = setInterval(() => setResendLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [resendLeft > 0]);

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
        setResendLeft(Math.max(0, res.resendIn ?? 120));
        setStep('code');
      })
      .catch(() => setError(t('netDown')))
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
          const held = res.resendIn || res.retryIn;
          if (held) setResendLeft(held);
          return setError(res.error);
        }
        if (!res.challenge) return;
        setChallenge(res.challenge);
        setExpiresAt(Date.now() + (res.expiresIn || 600) * 1000);
        setResendLeft(Math.max(0, res.resendIn ?? 120));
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
      .catch(() => setError(t('netDown')))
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
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  const goLogin = () => router.replace('/');

  return (
    <AuthScreen>
      <Image source={require('../assets/logo-dark.png')} style={s.brand} resizeMode="contain" />
      <Text style={s.title}>{t('forgotTitle')}</Text>
      {step === 'ask' ? <Text style={s.detail}>{t('forgotDetail')}</Text> : null}

      {step === 'ask' ? (
        <View style={s.block}>
          <AuthInput
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            placeholder={t('email')}
            value={email}
            onChangeText={setEmail}
            returnKeyType="done"
            onSubmitEditing={send}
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
              {busy ? t('botCheck') : t('sendCode')}
            </Text>
          </Pressable>
          <Text style={s.botNote}>{t('botOpen')}</Text>
        </View>
      ) : null}

      {step === 'code' ? (
        <View style={s.block}>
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
              setResendLeft(0); setExpiresAt(0);
            }}
          />
          <Pressable style={s.actions} disabled={resendLeft > 0 || busy} onPress={resend}>
            <Text style={[s.link, resendLeft > 0 || busy ? s.linkOff : null]}>
              {resendLeft > 0 ? `${t('resendCode')} ${t('resendWait', { time: clock(resendLeft) })}` : t('resendCode')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {step === 'new' ? (
        <View style={s.block}>
          {notice ? (
            <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
          ) : null}
          <AuthInput
            secureTextEntry
            autoComplete="new-password"
            placeholder={t('newPassword')}
            value={password}
            onChangeText={setPassword}
          />
          <AuthInput
            secureTextEntry
            autoComplete="new-password"
            placeholder={t('confirmPassword')}
            value={again}
            onChangeText={setAgain}
            returnKeyType="done"
            onSubmitEditing={apply}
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
          <Pressable style={s.actions} onPress={goLogin}>
            <Text style={s.link}>{t('backToLogin')}</Text>
          </Pressable>
        </View>
      ) : null}

      {step === 'done' ? (
        <View style={s.block}>
          <Text style={s.doneTitle}>{t('passwordChanged')}</Text>
          <Text style={s.detail}>{notice}</Text>
          <Pressable style={s.actions} onPress={goLogin}>
            <Text style={s.link}>{t('signIn')}</Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={s.footer}>
        {t('haveAccount')}{' '}
        <Text style={s.link} onPress={goLogin}>{t('signIn')}</Text>
      </Text>

      <View style={s.legalRow}>
        <Text style={s.legalLink} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'privacy' } })}>{t('privacy')}</Text>
        <Text style={s.legalLink} onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'terms' } })}>{t('terms')}</Text>
      </View>
    </AuthScreen>
  );
}

const s = StyleSheet.create({
  block: { width: '100%' },
  brand: { width: 141, height: 64, alignSelf: 'center', marginBottom: 20 },
  title: { fontSize: 30, fontWeight: '800', color: theme.ink, marginBottom: 16, textAlign: 'center' },
  detail: { fontSize: 14, color: theme.muted, textAlign: 'center', marginBottom: 16 },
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
  botNote: { fontSize: 12, color: theme.muted, textAlign: 'center', marginTop: 10 },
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
