'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthCode from '@/components/AuthCode';
import BrandLogo from '@/components/BrandLogo';
import CityPicker from '@/components/CityPicker';
import Turnstile from '@/components/Turnstile';
import DatePicker, { todayIso } from '@/components/DatePicker';
import { AuthResult, useApp } from '@/lib/AppContext';
import { API_ENABLED } from '@/lib/api';
import { findCity } from '@/lib/cities';
import { THEME_KEY, ageFromDob, countryOptions, uid } from '@/lib/utils';
import { IC } from '@/lib/icons';
import { SignupProvider, User } from '@/lib/types';
import type { TranslationKey } from '@/lib/i18n';

const GOOGLE_KEY = 'exposing-google';
type Prefill = { email: string; name: string; google_sub: string; ticket?: string };
type FieldName = 'name' | 'username' | 'email' | 'password' | 'dob' | 'country' | 'province' | 'city' | 'age' | 'legal';
type FieldErrors = Partial<Record<FieldName, string>>;
const FIELD_ORDER: FieldName[] = ['name', 'username', 'email', 'password', 'dob', 'country', 'province', 'city'];

/**
 * A failure the server wrote itself carries the handle for its own log line,
 * which is the one thing a visitor can quote back to someone who can read it.
 */
const serverRef = (res: AuthResult) => (res.requestId && res.status >= 500 && res.detail
  ? `${res.detail} (ref ${res.requestId})`
  : res.detail);

/**
 * A lock closes the sign-up door as well: the account or browser is paused.
 * A connection appears only for a deliberate staff ban, so this page says which
 * door is holding and for how long instead of blaming the email box.
 */
const banLine = (res: AuthResult, t: (key: TranslationKey, vars?: Record<string, string | number>) => string) =>
  t(res.banScope === 'device' ? 'e_bannedDevice' : res.banScope === 'ip' ? 'e_bannedIp' : 'e_locked',
    { time: Math.max(1, Math.ceil((res.retryIn || 0) / 60)) });

export default function SignupPage() {
  const { db, t, feature, waking, setDb, showToast, signupAccount, verifyCode, resendCode } = useApp();
  const router = useRouter();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [dob, setDob] = useState('');
  const [country, setCountry] = useState('Nepal');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [ageOk, setAgeOk] = useState(false);
  const [legalOk, setLegalOk] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  /** The bot check's answer, good for one press, and the press count that re-arms it. */
  const [cfToken, setCfToken] = useState('');
  const [check, setCheck] = useState(0);
  const fields = useRef<Partial<Record<FieldName, HTMLElement | null>>>({});
  const [busy, setBusy] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [code, setCode] = useState<{ challenge: string; expiresAt?: number; resendIn?: number } | null>(null);

  useEffect(() => {
    setMounted(true);
    const raw = sessionStorage.getItem(GOOGLE_KEY);
    if (!raw) return;
    sessionStorage.removeItem(GOOGLE_KEY);
    try {
      const next = JSON.parse(raw) as Prefill;
      setPrefill(next);
      setEmail(next.email);
      setName(next.name);
    } catch { /* a malformed hand-off is just no hand-off */ }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    return () => {
      const saved = localStorage.getItem(THEME_KEY);
      root.setAttribute('data-theme', saved === 'dark' ? 'dark' : 'light');
    };
  }, []);

  const showFieldError = (field: FieldName, message: string) => {
    setError('');
    setFieldErrors({ [field]: message });
    requestAnimationFrame(() => {
      const input = fields.current[field];
      if (!input) return;
      const focusable = input instanceof HTMLInputElement ? input : input.querySelector('input');
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focusable?.focus({ preventScroll: true });
    });
  };

  const clearFieldError = (field: FieldName) => setFieldErrors(prev => {
    if (!prev[field]) return prev;
    const next = { ...prev };
    delete next[field];
    return next;
  });

  const localAccount = (data: { name: string; username: string; email: string; dob: string; country: string; province?: string; city?: string; provider: SignupProvider }) => {
    // Signing up is never a second way in. An address or handle that already
    // belongs to someone has to be refused, not handed out as their session.
    const clash = db.users.find(u => u.username.toLowerCase() === data.username.toLowerCase() || u.email.toLowerCase() === data.email.toLowerCase());
    if (clash) {
      return clash.username.toLowerCase() === data.username.toLowerCase()
        ? showFieldError('username', t('e_taken'))
        : showFieldError('email', t('e_hasacc'));
    }
    const user: User = {
      id: uid(), email: data.email.toLowerCase(), username: data.username, name: data.name,
      role: 'user', verified: false, emailVerified: data.provider !== 'email', susp: null,
      provider: data.provider, dob: data.dob, country: data.country,
      province: data.province || '', city: data.city || '', bio: '',
      twoStep: false, joined: Date.now(), coins: 0, warning: null
    };
    setDb(prev => ({ ...prev, users: [...prev.users, user], meId: user.id }));
    showToast(t('welcome', { name: user.name }));
    router.push('/');
  };

  const validate = (): { field: FieldName; message: string } | null => {
    if (!name.trim()) return { field: 'name', message: t('fullName') };
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) return { field: 'username', message: t('e_user') };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { field: 'email', message: t('e_email') };
    if (!prefill && password.length < 10) return { field: 'password', message: t('e_pass') };
    if (!dob || ageFromDob(dob) < 13) return { field: 'dob', message: t('e_dob13') };
    // The city is what promotion targeting reads. A blank box is not "everywhere",
    // it is invisible, so it is asked for here — the one moment it is cheap to give.
    // A name the city book does not know is invisible the same way, which is why the
    // box under this label only hands over a place it found in its own list.
    if (!findCity(city)) return { field: 'city', message: city.trim() ? t('cityFromList') : t('e_city') };
    if (!ageOk) return { field: 'age', message: t('e_age') };
    if (!legalOk) return { field: 'legal', message: t('e_legal') };
    return null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const invalid = validate();
    if (invalid) return showFieldError(invalid.field, invalid.message);
    // Same reason as the sign-in form: with TURNSTILE_STRICT off the server takes a
    // tokenless request, so a press during the spin would open an account unchecked.
    if (db.settings.turnstileSiteKey && !cfToken) return setError(t('needBotCheck'));
    setError('');
    setFieldErrors({});
    const named = findCity(city);

    if (!API_ENABLED) {
      return localAccount({
        name: name.trim(), username, email, dob, country, province, city: named,
        provider: prefill ? 'google' : 'email'
      });
    }

    setBusy(true);
    try {
      const res = await signupAccount({
        username, email, password, name: name.trim(), dob, country, province, city: named,
        // The ticket is the server's own signature on the Google sign-in; a raw
        // `google` block would be our word for nothing the server verified.
        ticket: prefill?.ticket,
        cf_token: cfToken,
      });
      if (!res.ok) {
        if (res.locked) return setError(banLine(res, t));
        const detail = serverRef(res) || '';
        const field = FIELD_ORDER.find(name => res.errors?.[name]?.length) || (
          /password/i.test(detail) ? 'password'
            : /username/i.test(detail) ? 'username'
              : /email/i.test(detail) ? 'email'
                : /date of birth/i.test(detail) ? 'dob'
                  : /country/i.test(detail) ? 'country'
                    : /city/i.test(detail) ? 'city' : undefined
        );
        if (field) return showFieldError(field, res.errors?.[field]?.[0] || detail || t('e_email'));
        setError(detail || t('e_email'));
        return;
      }
      if (res.challenge) {
        setCode({
          challenge: res.challenge,
          expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : undefined,
          resendIn: res.resendIn,
        });
        return;
      }
      showToast(t('welcome', { name: res.user?.name || name.trim() }));
      router.push('/');
    } finally {
      setBusy(false);
      // Spent or refused, that answer is gone, and a second press with the same one
      // is a second refusal the person cannot explain to themselves.
      setCheck(n => n + 1);
    }
  };

  const confirmCode = async (value: string) => {
    if (!code) return;
    setBusy(true);
    try {
      const res = await verifyCode(code.challenge, value);
      if (res.ok && res.user) {
        showToast(t('welcome', { name: res.user.name || res.user.username }));
        router.push('/');
        return;
      }
      if (res.ok && res.challenge) {
        setCode({
          challenge: res.challenge,
          expiresAt: res.expiresIn ? Date.now() + res.expiresIn * 1000 : code.expiresAt,
          resendIn: res.resendIn ?? code.resendIn,
        });
        return;
      }
      setError(res.attemptsLeft !== undefined && res.attemptsLeft > 0
        ? `${serverRef(res)} ${t(res.attemptsLeft === 1 ? 'codeTryOne' : 'codeTriesLeft', { n: res.attemptsLeft })}`
        : serverRef(res) || t('wrongCode'));
    } finally {
      setBusy(false);
    }
  };

  /** The hold is the server's answer, so this page never invents the wait it shows. */
  const resend = async () => {
    if (!code) return;
    setBusy(true);
    try {
      const res = await resendCode(code.challenge);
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
    } finally {
      setBusy(false);
    }
  };

  const socialAccount = (provider: 'facebook' | 'apple', demo: { name: string; username: string; email: string; dob: string; city: string }) => {
    localAccount({ ...demo, country: 'Nepal', province: 'Bagmati', provider });
  };

  if (!mounted) return null;

  if (code) {
    return (
      <div className="login-container signup-container">
        <div className="login-content signup-content">
          <BrandLogo height={56} className="login-brand" href="/" />
          {waking ? <p className="auth-notice" role="status">{t('waking')}</p> : null}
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
            backLabel={t('backToLogin')}
            onCode={confirmCode}
            onResend={resend}
            onBack={() => { setCode(null); setError(''); }}
          />
        </div>
      </div>
    );
  }

  const showSocial = !API_ENABLED && (feature('facebookLogin') || feature('appleLogin'));

  return (
    <div className="login-container signup-container">
      <div className="login-content signup-content">
        <BrandLogo height={56} className="login-brand" href="/" />
        <h1 className="login-title">{t('signupTitle')}</h1>
        <p className="signup-sub">{t('signupSub')}</p>
        {waking ? <p className="auth-notice" role="status">{t('waking')}</p> : null}

        {feature('facebookLogin') && !API_ENABLED && (
          <button type="button" className="social-btn" onClick={() => socialAccount('facebook', { name: 'Puja Rai', username: 'puja_fb', email: 'puja.rai@facebook.demo', dob: '1997-09-22', city: 'Dharan' })}>{IC.fb}<span>{t('facebook')}</span></button>
        )}
        {feature('appleLogin') && !API_ENABLED && (
          <button type="button" className="social-btn" onClick={() => socialAccount('apple', { name: 'Niraj Thapa', username: 'niraj_a', email: 'niraj@icloud.demo', dob: '1995-01-30', city: 'Pokhara' })}>{IC.apple}<span>{t('apple')}</span></button>
        )}
        {showSocial && <div className="login-divider">{t('or')}</div>}

        {prefill ? <p className="auth-notice" role="status">{t('googleHandoff', { email: prefill.email })}</p> : null}

        <form onSubmit={submit} className="signup-form" noValidate>
          <label className="signup-field">
            <span>{t('fullName')} *</span>
            <input
              ref={el => { fields.current.name = el; }}
              className="login-input"
              type="text"
              value={name}
              maxLength={60}
              autoComplete="off"
              placeholder={t('fullName')}
              aria-invalid={!!fieldErrors.name}
              aria-describedby={fieldErrors.name ? 'signup-name-error' : undefined}
              onChange={e => { setName(e.target.value); clearFieldError('name'); }}
            />
            {fieldErrors.name ? <span className="signup-field-error" id="signup-name-error" role="alert">{fieldErrors.name}</span> : null}
          </label>
          <label className="signup-field">
            <span>{t('username')} *</span>
            <input
              ref={el => { fields.current.username = el; }}
              className="login-input"
              type="text"
              value={username}
              maxLength={20}
              autoComplete="off"
              placeholder="sita_k"
              aria-invalid={!!fieldErrors.username}
              aria-describedby={fieldErrors.username ? 'signup-username-error' : undefined}
              onChange={e => { setUsername(e.target.value.replace(/\s/g, '_')); clearFieldError('username'); }}
            />
            {fieldErrors.username ? <span className="signup-field-error" id="signup-username-error" role="alert">{fieldErrors.username}</span> : null}
          </label>
          <label className="signup-field">
            <span>{t('email')} *</span>
            <input
              ref={el => { fields.current.email = el; }}
              className="login-input"
              type="email"
              value={email}
              autoComplete="off"
              placeholder="you@example.com"
              readOnly={!!prefill}
              aria-invalid={!!fieldErrors.email}
              aria-describedby={fieldErrors.email ? 'signup-email-error' : undefined}
              onChange={e => { setEmail(e.target.value); clearFieldError('email'); }}
            />
            {fieldErrors.email ? <span className="signup-field-error" id="signup-email-error" role="alert">{fieldErrors.email}</span> : null}
          </label>
          {!prefill && (
            <label className="signup-field">
              <span>{t('password')} *</span>
              <input
                ref={el => { fields.current.password = el; }}
                className="login-input"
                type="password"
                value={password}
                autoComplete="new-password"
                placeholder="••••••••"
                aria-invalid={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? 'signup-password-error' : undefined}
                onChange={e => { setPassword(e.target.value); clearFieldError('password'); }}
              />
              {fieldErrors.password ? <span className="signup-field-error" id="signup-password-error" role="alert">{fieldErrors.password}</span> : null}
            </label>
          )}
          <div className="signup-row">
            <div className="signup-field">
              <span>{t('dob')} *</span>
              <DatePicker
                className="login-input"
                value={dob}
                max={todayIso()}
                invalid={!!fieldErrors.dob}
                describedBy={fieldErrors.dob ? 'signup-dob-error' : undefined}
                register={el => { fields.current.dob = el; }}
                onChange={v => { setDob(v); clearFieldError('dob'); }}
              />
              {fieldErrors.dob ? <span className="signup-field-error" id="signup-dob-error" role="alert">{fieldErrors.dob}</span> : null}
            </div>
            <label className="signup-field">
              <span>{t('country')} *</span>
              <select
                ref={el => { fields.current.country = el; }}
                className="login-input"
                value={country}
                aria-invalid={!!fieldErrors.country}
                aria-describedby={fieldErrors.country ? 'signup-country-error' : undefined}
                onChange={e => { setCountry(e.target.value); clearFieldError('country'); }}
              >
                {countryOptions(country).map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              {fieldErrors.country ? <span className="signup-field-error" id="signup-country-error" role="alert">{fieldErrors.country}</span> : null}
            </label>
          </div>
          <div className="signup-row">
            <label className="signup-field">
              <span>{t('province')} ({t('optional')})</span>
              <input
                ref={el => { fields.current.province = el; }}
                className="login-input"
                type="text"
                value={province}
                maxLength={40}
                autoComplete="off"
                aria-invalid={!!fieldErrors.province}
                aria-describedby={fieldErrors.province ? 'signup-province-error' : undefined}
                onChange={e => { setProvince(e.target.value); clearFieldError('province'); }}
              />
              {fieldErrors.province ? <span className="signup-field-error" id="signup-province-error" role="alert">{fieldErrors.province}</span> : null}
            </label>
            <div className="signup-field">
              <span>{t('cityRequired')}</span>
              <CityPicker
                ref={el => { fields.current.city = el; }}
                inputClassName="login-input"
                text={city}
                onText={v => { setCity(v); clearFieldError('city'); }}
                onPick={setCity}
                placeholder={t('cityPick')}
                ariaLabel={t('city')}
                invalid={!!fieldErrors.city}
                describedBy={fieldErrors.city ? 'signup-city-error' : undefined}
              />
              {fieldErrors.city ? <span className="signup-field-error" id="signup-city-error" role="alert">{fieldErrors.city}</span> : null}
            </div>
          </div>

          <div className="signup-check-wrap">
            <label className="signup-check">
              <input
                ref={el => { fields.current.age = el; }}
                type="checkbox"
                checked={ageOk}
                aria-invalid={!!fieldErrors.age}
                aria-describedby={fieldErrors.age ? 'signup-age-error' : undefined}
                onChange={e => { setAgeOk(e.target.checked); clearFieldError('age'); }}
              />
              <span>{t('ageConfirm')}</span>
            </label>
            {fieldErrors.age ? <span className="signup-field-error" id="signup-age-error" role="alert">{fieldErrors.age}</span> : null}
          </div>
          <div className="signup-check-wrap">
            <label className="signup-check">
              <input
                ref={el => { fields.current.legal = el; }}
                type="checkbox"
                checked={legalOk}
                aria-invalid={!!fieldErrors.legal}
                aria-describedby={fieldErrors.legal ? 'signup-legal-error' : undefined}
                onChange={e => { setLegalOk(e.target.checked); clearFieldError('legal'); }}
              />
              <span>
                {t('legalTick')}{' '}
                <span className="signup-legal-links">
                  (<Link href="/legal/terms" target="_blank" rel="noopener">{t('terms')}</Link> · <Link href="/legal/user-policy" target="_blank" rel="noopener">{t('userPolicy')}</Link> · <Link href="/legal/privacy" target="_blank" rel="noopener">{t('privacy')}</Link> · <Link href="/legal/cookies" target="_blank" rel="noopener">{t('cookies')}</Link>)
                </span>
              </span>
            </label>
            {fieldErrors.legal ? <span className="signup-field-error" id="signup-legal-error" role="alert">{fieldErrors.legal}</span> : null}
          </div>

          {db.settings.turnstileSiteKey ? (
            <Turnstile
              siteKey={db.settings.turnstileSiteKey}
              attempt={check}
              theme="dark"
              onToken={setCfToken}
              onFailed={message => setError(message)}
            />
          ) : null}
          {error && <p className="signup-error" role="alert">{error}</p>}
          <button type="submit" className={`login-submit ${busy ? '' : 'active'}`} disabled={busy}>{busy ? t('checking') : t('signup')}</button>
        </form>

        <p className="login-footer">
          {t('haveAccount')} <Link href="/login">{t('signIn')}</Link>
        </p>
      </div>
    </div>
  );
}
