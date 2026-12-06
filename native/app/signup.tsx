import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import AuthCode from '../components/AuthCode';
import AuthScreen, { AuthInput, useLift } from '../components/AuthScreen';
import CityField from '../components/CityField';
import DatePicker, { todayIso } from '../components/DatePicker';
import SelectField from '../components/SelectField';
import { useApp, type SignupPayload } from '../lib/AppContext';
import { findCity } from '../lib/cities';
import { dark as theme } from '../lib/theme';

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

/** The whole country list the site sells targeting from. */
const COUNTRIES = ['Nepal'];
const countryOptions = (current?: string): string[] =>
  current && !COUNTRIES.includes(current) ? [...COUNTRIES, current] : COUNTRIES;

interface CodeStep {
  challenge: string;
  expiresAt?: number;
  /** Seconds the server holds this address before it will carry another letter. */
  resendIn?: number;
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
  const [country, setCountry] = useState('Nepal');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [ageOk, setAgeOk] = useState(false);
  const [legalOk, setLegalOk] = useState(false);
  const [error, setError] = useState('');
  /** Which box the last refusal was about, so only that one is drawn red. */
  const [bad, setBad] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<CodeStep | null>(null);
  const [toast, setToast] = useState('');
  const lift = useLift();
  const errorBox = useRef<React.ComponentRef<typeof View> | null>(null);

  // The site's page scrolls the refusal into view because the browser does it for a
  // focused field; a phone has no such thing, so a card painted under the keys is a
  // refusal nobody reads.
  useEffect(() => {
    if (error && !code) lift(errorBox.current, 40);
  }, [error, code, lift]);

  const done = (nameValue: string) => {
    setToast(t('welcome', { name: nameValue }));
    setTimeout(() => router.replace('/feed'), 900);
  };

  const refuse = (field: string, message: string) => {
    setBad(field);
    setError(message);
  };

  /** Typing into the box the refusal was about takes the red off it. */
  const clear = () => {
    if (error) setError('');
    if (bad) setBad('');
  };

  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return refuse('name', t('fullName'));
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return refuse('username', t('e_user'));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refuse('email', t('e_email'));
    if (!prefill && password.length < 10) return refuse('password', t('e_pass'));
    if (!dob || ageFromDob(dob) < 13) return refuse('dob', t('e_dob13'));
    // The city is what promotion targeting reads. A blank box is not "everywhere",
    // it is invisible, so it is asked for here. A name the city book does not know
    // is invisible the same way, which is why the box only hands over a place from
    // the list.
    if (!findCity(city)) return refuse('city', city.trim() ? t('cityFromList') : t('e_city'));
    if (!ageOk) return refuse('age', t('e_age'));
    if (!legalOk) return refuse('legal', t('e_legal'));
    setBad('');
    setError('');
    setBusy(true);
    const payload: SignupPayload = {
      username,
      email,
      password: prefill ? '' : password,
      name: trimmed,
      dob,
      country,
      province: province.trim() || undefined,
      city: findCity(city),
      ticket: prefill?.ticket,
    };
    signUp(payload)
      .then((res) => {
        if (res.ok && res.user) return done(res.user.name || res.user.username || '');
        if (res.ok && res.challenge) {
          setCode({
            challenge: res.challenge,
            expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
            resendIn: res.resendIn,
          });
          return;
        }
        setError(res.detail || t('e_email'));
      })
      .catch(() => setError(t('netDown')))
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
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  /** The hold shown on the button is the server's number, so a moved clock cannot shorten it. */
  const resend = () => {
    if (!code) return Promise.resolve(undefined);
    setBusy(true);
    return resendOtp(code.challenge)
      .then((res) => {
        if (res.error) {
          setError(res.error);
          return res.resendIn || res.retryIn;
        }
        setCode({
          challenge: res.challenge || code.challenge,
          expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
          resendIn: res.resendIn,
        });
        setError('');
        return res.resendIn;
      })
      .catch(() => setError(t('netDown')))
      .finally(() => setBusy(false));
  };

  const goLegal = (doc: string) => router.push({ pathname: '/legal/[doc]', params: { doc } });

  return (
    <AuthScreen toast={toast}>
      <Image source={require('../assets/logo-dark.png')} style={s.brand} resizeMode="contain" />
      <Text style={s.title}>{t('signupTitle')}</Text>
      <Text style={s.sub}>{t('signupSub')}</Text>

      {code ? (
        <View style={s.block}>
          <AuthCode
            title={t('codeTitle')}
            detail={t('codeVerifyDetail', { email })}
            hint={t('codeSentTo', { email })}
            expiresAt={code.expiresAt}
            resendIn={code.resendIn}
            error={error}
            busy={busy}
            submitLabel={t('confirm')}
            resendLabel={t('resendCode')}
            backLabel={t('back')}
            onCode={confirmCode}
            onResend={resend}
            onBack={() => { setCode(null); setError(''); setBad(''); }}
          />
        </View>
      ) : (
        <View style={s.block}>
          <Text style={s.label}>{`${t('fullName')} *`}</Text>
          <AuthInput
            value={name}
            onChangeText={(v) => { setName(v); clear(); }}
            placeholder={t('fullName')}
            maxLength={60}
            autoComplete="off"
          />

          <Text style={s.label}>{`${t('username')} *`}</Text>
          <AuthInput
            value={username}
            onChangeText={(v) => { setUsername(v.replace(/\s/g, '_')); clear(); }}
            placeholder="sita_k"
            maxLength={20}
            autoCapitalize="none"
            autoComplete="off"
          />

          <Text style={s.label}>{`${t('email')} *`}</Text>
          <AuthInput
            value={email}
            onChangeText={(v) => { setEmail(v); clear(); }}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="off"
            editable={!prefill}
            fieldStyle={prefill ? s.textOff : undefined}
          />

          {!prefill ? (
            <>
              <Text style={s.label}>{`${t('password')} *`}</Text>
              <AuthInput
                value={password}
                onChangeText={(v) => { setPassword(v); clear(); }}
                placeholder="••••••••"
                secureTextEntry
                autoComplete="new-password"
              />
            </>
          ) : null}

          <Text style={s.label}>{`${t('dob')} *`}</Text>
          <DatePicker value={dob} onChange={(v) => { setDob(v); clear(); }} max={todayIso()} invalid={bad === 'dob'} palette={theme} />

          <Text style={s.label}>{`${t('country')} *`}</Text>
          <SelectField
            label={t('country')}
            options={countryOptions(country)}
            value={country}
            onPick={(v) => { setCountry(v); clear(); }}
            palette={theme}
          />

          <Text style={s.label}>{`${t('province')} (${t('optional')})`}</Text>
          <AuthInput
            value={province}
            onChangeText={(v) => { setProvince(v); clear(); }}
            placeholder={t('province')}
            maxLength={40}
            autoComplete="off"
          />

          <Text style={s.label}>{t('cityRequired')}</Text>
          <CityField
            text={city}
            onText={(v) => { setCity(v); clear(); }}
            onPick={(v) => { setCity(v); clear(); }}
            placeholder={t('cityPick')}
            invalid={bad === 'city'}
            palette={theme}
          />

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
                <Text style={s.link} onPress={() => goLegal('terms')}>{t('terms')}</Text>
                <Text style={s.link} onPress={() => goLegal('user-policy')}>{t('userPolicy')}</Text>
                <Text style={s.link} onPress={() => goLegal('privacy')}>{t('privacy')}</Text>
                <Text style={s.link} onPress={() => goLegal('cookies')}>{t('cookies')}</Text>
              </View>
            </View>
          </Pressable>

          {error ? (
            <View ref={errorBox} style={s.errorBox}>
              <Text style={s.error}>{error}</Text>
            </View>
          ) : null}
          <Pressable style={[s.submit, !busy ? s.submitOn : null]} disabled={busy} onPress={submit}>
            <Text style={[s.submitText, !busy ? s.submitTextOn : null]}>
              {busy ? t('botCheck') : t('signup')}
            </Text>
          </Pressable>
          <Text style={s.botNote}>{t('botOpen')}</Text>
        </View>
      )}

      <Text style={s.footer}>
        {t('haveAccount')}{' '}
        <Text style={s.link} onPress={() => router.push('/')}>{t('signIn')}</Text>
      </Text>
    </AuthScreen>
  );
}

const s = StyleSheet.create({
  block: { width: '100%' },
  brand: { width: 141, height: 64, alignSelf: 'center', marginBottom: 20 },
  title: { fontSize: 30, fontWeight: '800', color: theme.ink, marginBottom: 8, textAlign: 'center' },
  sub: { fontSize: 14, color: theme.muted, marginBottom: 24, textAlign: 'center' },
  label: { fontSize: 12, fontWeight: '700', color: theme.muted, marginBottom: 6 },
  textOff: { color: theme.muted },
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
  botNote: { fontSize: 12, color: theme.muted, textAlign: 'center', marginTop: 10 },
  footer: { marginTop: 16, fontSize: 14, color: theme.muted, textAlign: 'center' },
  link: { fontSize: 14, color: theme.brand },
});
