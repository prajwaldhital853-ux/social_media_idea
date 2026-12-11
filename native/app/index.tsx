import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import AuthCode from '../components/AuthCode';
import AuthScreen, { AuthInput } from '../components/AuthScreen';
import GoogleMark from '../components/GoogleMark';
import { useApp, type AuthResult } from '../lib/AppContext';
import { preRunTurnstile } from '../lib/turnstile';
import { dark as theme } from '../lib/theme';

type Step =
  | { kind: 'form' }
  | { kind: 'code'; challenge: string; expiresAt?: number; resendIn?: number; hint?: string };

/** 4:59, or 6:20:00. A repeat guesser is told the truth about a longer wait. */
const clock = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

const GOOGLE_HINT = 'No browser on this phone opened, so Google could not finish. Sign in with your email instead.';

export default function LoginScreen() {
  const { t, signIn, confirmOtp, resendOtp, booted, me, googleSignIn, googleToken, adoptGoogle, mode } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ flashed?: string }>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  /** Seconds left on the cooloff, or null once it is over. */
  const [lockedFor, setLockedFor] = useState<number | null>(null);
  /** Which door the server closed: the account, this device, or the network. */
  const [banScope, setBanScope] = useState('email');
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // A screen the reader was leaving hands its sentence over to this one, since this
  // is the page a seat that has just ended lands on.
  useFocusEffect(useCallback(() => {
    // The check is answered while the form is being read, not while a press waits on it:
    // the token minted here is spent by the first press, and a fresh one is minted behind it.
    void preRunTurnstile(mode === 'light' ? 'light' : 'dark');
    if (params.flashed) showToast(String(params.flashed));
    // The minted answer is only spendable for a few minutes, and a reader who sits on
    // this form longer than that hands Google's sheet back an app that has to solve the
    // check again after the pick — the pause they feel between the account and the next
    // page. A beat keeps an answer in hand for however long the form is up.
    const beat = setInterval(() => {
      void preRunTurnstile(mode === 'light' ? 'light' : 'dark', true);
    }, 120_000);
    return () => clearInterval(beat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.flashed, mode]));

  useEffect(() => {
    if (!lockedFor) return;
    if (lockedFor <= 1) {
      setLockedFor(null);
      setNotice(t('lockedReady'));
      return;
    }
    const id = setTimeout(() => setLockedFor(lockedFor - 1), 1000);
    return () => clearTimeout(id);
  }, [lockedFor, t]);

  const done = (name: string) => {
    showToast(t('welcome', { name }));
    router.replace('/feed');
  };

  // A phone that kept its seat is not a stranger at the door. The boot read names the
  // member before this screen ever paints, so the only honest thing left to do is walk
  // them to the feed they closed the app on: showing a form to somebody already signed
  // in is what made every reopen look like a sign-out.
  useEffect(() => {
    if (booted && me) router.replace('/feed');
  }, [booted, me, router]);

  const attemptsLeftText = (n: number) => t(n === 1 ? 'attemptLeftOne' : 'attemptsLeft', { n });
  const triesLeft = (n: number) => t(n === 1 ? 'codeTryOne' : 'codeTriesLeft', { n });

  const afterAuth = (res: AuthResult) => {
    if (res.ok && res.user) {
      done(res.user.name || res.user.username || '');
      return;
    }
    if (res.ok && res.challenge) {
      setStep({
        kind: 'code',
        challenge: res.challenge,
        expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
        resendIn: res.resendIn,
        hint: res.emailHint,
      });
      return;
    }
    if (res.needsSignup && res.prefill) {
      router.push({ pathname: '/signup', params: { email: res.prefill.email, name: res.prefill.name, ticket: res.prefill.ticket } });
      return;
    }
    // The account simply has no password to type, because Google opened it.
    if (res.googleOnly) {
      setError('');
      setNotice(res.detail || t('googleOnlyHint'));
      return;
    }
    if (res.suspended) {
      setError('');
      setNotice(res.detail || t('suspNotice'));
      return;
    }
    if (res.locked) {
      setError('');
      setNotice('');
      setBanScope(res.banScope === 'ip' || res.banScope === 'device' ? res.banScope : 'email');
      setLockedFor(res.retryIn !== undefined && res.retryIn !== null && res.retryIn > 0 ? res.retryIn : 0);
      return;
    }
    // The password was right and the address was never confirmed: hand over the code.
    if (res.emailNotVerified && res.challenge) {
      setError('');
      setNotice(t('emailNotVerified'));
      setStep({
        kind: 'code',
        challenge: res.challenge,
        expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
        resendIn: res.resendIn,
        hint: res.emailHint || email.trim(),
      });
      return;
    }
    setError(res.attemptsLeft !== undefined && res.attemptsLeft > 0
      ? `${res.detail || ''} ${attemptsLeftText(res.attemptsLeft)}`.trim()
      : res.detail || t('needEmail'));
  };

  const submit = () => {
    const value = email.trim();
    if (!value) return setError(t('needEmail'));
    if (!value.includes('@')) return setError(t('needEmailAt'));
    if (!password) return setError(t('e_nopass'));
    setError('');
    setNotice('');
    setBusy(true);
    signIn(value.toLowerCase(), password)
      .then(afterAuth)
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  const confirmCode = (code: string) => {
    if (step.kind !== 'code') return;
    setBusy(true);
    confirmOtp(step.challenge, code)
      .then((res) => {
        if (res.ok && res.user) return done(res.user.name || res.user.username || '');
        if (res.ok && res.challenge) {
          setStep({
            ...step,
            challenge: res.challenge,
            expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : step.expiresAt,
            resendIn: res.resendIn ?? step.resendIn,
          });
          return;
        }
        setError(res.attemptsLeft !== undefined && res.attemptsLeft > 0
          ? `${res.detail || t('wrongCode')} ${triesLeft(res.attemptsLeft)}`
          : res.detail || t('wrongCode'));
      })
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  /** The hold shown on the button is the server's number, so a moved clock cannot shorten it. */
  const resend = () => {
    if (step.kind !== 'code') return Promise.resolve(undefined);
    setBusy(true);
    return resendOtp(step.challenge)
      .then((res) => {
        if (res.error) {
          setError(res.error);
          return res.resendIn || res.retryIn;
        }
        setStep({
          ...step,
          challenge: res.challenge || step.challenge,
          expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
          resendIn: res.resendIn,
        });
        setError('');
        return res.resendIn;
      })
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  /**
   * Google opens its own sheet inside the app and the seat it earns is spent at the
   * server's Google door, so the answer is an ordinary auth answer. A phone that cannot
   * run that sheet gets the sign-in page in the app's own tab instead of a trip to the
   * browser across the phone, and a tap that was simply dismissed does nothing at all.
   */
  const withGoogle = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const tried = await googleToken();
      if (tried.kind === 'result') { afterAuth(tried.res); return; }
      if (tried.kind === 'cancelled') return;
      if (tried.kind === 'unavailable') {
        // The app is about to leave for a page, and the reader deserves to know it is
        // Google's own answer rather than the app choosing to.
        setNotice(`Google's sheet is not available on this build (${tried.why}), so this finishes on a sign-in page instead.`);
      }
      const trip = await googleSignIn();
      if (trip.kind === 'handoff') {
        const out = await adoptGoogle(trip.hand);
        if (out === 'signup' && trip.hand.signup) {
          router.push({ pathname: '/signup', params: trip.hand.signup });
        }
        // A kept seat names itself, and this page moves on the moment it does.
        return;
      }
      if (trip.kind === 'failed') showToast(GOOGLE_HINT);
    } finally {
      setBusy(false);
    }
  };

  const canSubmit = email.trim().length > 0 && password.length > 0 && !busy;
  const banTitle = banScope === 'ip' ? t('banIpTitle') : banScope === 'device' ? t('banDeviceTitle') : t('lockedTitle');
  const banDetail = banScope === 'ip' ? t('banIpDetail') : banScope === 'device' ? t('banDeviceDetail') : t('lockedDetail');

  const goLegal = (doc: string) => router.push({ pathname: '/legal/[doc]', params: { doc } });

  return (
    <AuthScreen toast={toast}>
      <Image source={require('../assets/logo-dark.png')} style={s.brand} resizeMode="contain" />
      <Text style={s.title}>{t('loginTitle')}</Text>

      {step.kind === 'form' && lockedFor === null ? (
        <View style={s.block}>
          <Pressable style={s.guest} onPress={() => router.replace('/feed')}>
            <Ionicons name="eye-outline" size={17} color={theme.muted} />
            <Text style={s.guestText}>{t('guestModeCta')}</Text>
          </Pressable>
          <Text style={s.guestNote}>{t('guestDetail')}</Text>

          <Pressable style={s.google} disabled={busy} onPress={() => { void withGoogle(); }}>
            <GoogleMark size={20} />
            <Text style={s.googleText}>{busy ? 'Waiting for Google…' : 'Sign in with Google'}</Text>
          </Pressable>
          <View style={s.divider}>
            <View style={s.dividerLine} />
            <Text style={s.dividerText}>{t('or')}</Text>
            <View style={s.dividerLine} />
          </View>

          <AuthInput
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            placeholder={t('email')}
            value={email}
            onChangeText={setEmail}
          />
          <AuthInput
            secureTextEntry
            autoComplete="password"
            placeholder={t('password')}
            value={password}
            onChangeText={setPassword}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          {error ? (
            <View style={s.errorBox}><Text style={s.error}>{error}</Text></View>
          ) : null}
          {notice ? (
            <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
          ) : null}
          <Pressable style={[s.submit, canSubmit ? s.submitOn : null]} disabled={!canSubmit} onPress={submit}>
            <Text style={[s.submitText, canSubmit ? s.submitTextOn : null]}>
              {busy ? t('botCheck') : t('signIn')}
            </Text>
          </Pressable>
          <Pressable style={s.forgot} onPress={() => router.push('/forgot')}>
            <Text style={s.forgotText}>{t('forgot')}</Text>
          </Pressable>
        </View>
      ) : null}

      {step.kind === 'code' ? (
        <View style={s.block}>
          {notice ? (
            <View style={s.noticeBox}><Text style={s.notice}>{notice}</Text></View>
          ) : null}
          <AuthCode
            title={t('codeTitle')}
            detail={t('codeDetail')}
            hint={step.hint ? t('codeSentTo', { email: step.hint }) : undefined}
            expiresAt={step.expiresAt}
            resendIn={step.resendIn}
            error={error}
            busy={busy}
            submitLabel={t('confirm')}
            resendLabel={t('resendCode')}
            backLabel={t('backToLogin')}
            onCode={confirmCode}
            onResend={resend}
            onBack={() => { setStep({ kind: 'form' }); setError(''); setNotice(''); }}
          />
        </View>
      ) : null}

      {lockedFor !== null ? (
        <View style={s.block}>
          <Text style={s.lockTitle}>{banTitle}</Text>
          <Text style={s.lockDetail}>{banDetail}</Text>
          {lockedFor > 0 ? (
            <Text style={s.lockClock}>{t('lockedWait', { time: clock(lockedFor) })}</Text>
          ) : (
            <Pressable style={s.actions} onPress={() => setLockedFor(null)}>
              <Text style={s.link}>{t('backToLogin')}</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {lockedFor === null ? (
        <Text style={s.footer}>
          Don't have an account?{' '}
          <Text style={s.link} onPress={() => router.push('/signup')}>{t('signUp')}</Text>
        </Text>
      ) : null}

      <View style={s.legalRow}>
        <Text style={s.legalLink} onPress={() => goLegal('privacy')}>{t('privacy')}</Text>
        <Text style={s.legalLink} onPress={() => goLegal('terms')}>{t('terms')}</Text>
        <Text style={s.legalLink} onPress={() => goLegal('user-policy')}>{t('userPolicy')}</Text>
        <Text style={s.legalLink} onPress={() => goLegal('cookies')}>{t('cookies')}</Text>
      </View>
    </AuthScreen>
  );
}

const s = StyleSheet.create({
  block: { width: '100%' },
  brand: { width: 141, height: 64, alignSelf: 'center', marginBottom: 20 },
  title: { fontSize: 30, fontWeight: '800', color: theme.ink, marginBottom: 28, textAlign: 'center' },
  // Google's own outline pill, the one the site lets Google draw: white, hairline
  // border, the four-colour mark and the dark label.
  google: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
    minHeight: 40, borderRadius: 9999, borderWidth: 1, borderColor: '#DADCE0',
    backgroundColor: '#FFFFFF', paddingHorizontal: 16, paddingVertical: 10, marginBottom: 8,
  },
  googleText: { fontSize: 15, fontWeight: '500', color: '#3C4043' },
  guest: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    minHeight: 40, borderRadius: 9999, borderWidth: 1, borderColor: theme.line,
    paddingHorizontal: 16, paddingVertical: 10, marginBottom: 4,
  },
  guestText: { fontSize: 15, fontWeight: '600', color: theme.muted },
  guestNote: { fontSize: 12.5, color: theme.muted, textAlign: 'center', marginBottom: 14 },
  divider: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  dividerLine: { flex: 1, height: 1, backgroundColor: theme.line },
  dividerText: { fontSize: 14, color: theme.muted, marginHorizontal: 12 },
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
  forgot: { alignItems: 'center', marginTop: 12, paddingVertical: 2 },
  forgotText: { fontSize: 14, color: theme.muted },
  lockTitle: { fontSize: 20, fontWeight: '800', color: theme.ink, marginBottom: 8, textAlign: 'center' },
  lockDetail: { fontSize: 14, color: theme.muted, textAlign: 'center', marginBottom: 10 },
  lockClock: { fontSize: 26, fontWeight: '800', color: theme.brand, textAlign: 'center' },
  actions: { alignItems: 'center', marginTop: 12 },
  link: { fontSize: 14, color: theme.brand },
  footer: { marginTop: 16, fontSize: 14, color: theme.muted, textAlign: 'center' },
  legalRow: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center',
    columnGap: 16, rowGap: 6, marginTop: 18,
  },
  legalLink: { fontSize: 12, color: theme.muted },
});
