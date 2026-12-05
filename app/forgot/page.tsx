'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import BrandLogo from '@/components/BrandLogo';
import Turnstile from '@/components/Turnstile';
import { useApp } from '@/lib/AppContext';
import { API_ENABLED } from '@/lib/api';
import { THEME_KEY } from '@/lib/utils';

type Step = 'ask' | 'code' | 'new' | 'done';

/** 1:58 — both clocks on this screen are minutes and seconds. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export default function ForgotPage() {
  const { t, db, requestPasswordReset, verifyResetCode, confirmPasswordReset, resendCode } = useApp();
  const router = useRouter();
  const [step, setStep] = useState<Step>('ask');
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // The code's life is an instant read against a ticking clock, so a backgrounded
  // tab that skipped ticks still shows the true remaining time.
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(0);
  // The resend hold is counted down instead of compared to a deadline: the number
  // came from the server, and a device clock moved forward would otherwise clear
  // this screen's wait while the server still refused the send.
  const [resendLeft, setResendLeft] = useState(0);
  /** The bot check's answer, good for one press, and the press count that re-arms it. */
  const [cfToken, setCfToken] = useState('');
  const [check, setCheck] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    return () => {
      const saved = localStorage.getItem(THEME_KEY);
      root.setAttribute('data-theme', saved === 'dark' ? 'dark' : 'light');
    };
  }, []);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (resendLeft <= 0) return;
    const id = setInterval(() => setResendLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [resendLeft > 0]);

  const expiresLeft = expiresAt > now ? Math.ceil((expiresAt - now) / 1000) : 0;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!value) return setError(t('needEmail'));
    if (!value.includes('@')) return setError(t('needEmailAt'));
    if (!API_ENABLED) return setError(t('resetNeedsServer'));
    // The address door is where an attacker learns which emails hold accounts, and
    // with TURNSTILE_STRICT off the server takes the request without a token, so the
    // wait on this box has to be honoured here.
    if (db.settings.turnstileSiteKey && !cfToken) return setError(t('needBotCheck'));
    setError('');
    setNotice('');
    setBusy(true);
    const res = await requestPasswordReset(value, cfToken);
    setBusy(false);
    // Spent or refused, the answer is gone: re-arm before the person reads the line.
    setCheck(n => n + 1);
    if (res.error) return setError(res.error);
    // The letter is the same whether or not an account stands behind the address,
    // so the screen says that much and nothing more.
    setNotice(t('resetSent'));
    if (!res.challenge) return;
    setChallenge(res.challenge);
    setExpiresAt(Date.now() + (res.expiresIn || 600) * 1000);
    setResendLeft(Math.max(0, res.resendIn ?? 120));
    setStep('code');
  };

  const resend = async () => {
    if (!challenge || resendLeft > 0 || busy) return;
    setBusy(true);
    setError('');
    const res = await resendCode(challenge);
    setBusy(false);
    if (res.error) {
      // The server holds the real wait, so its number wins over this screen's.
      const held = res.resendIn || res.retryIn;
      if (held) setResendLeft(held);
      return setError(res.error);
    }
    if (!res.challenge) return;
    setChallenge(res.challenge);
    setCode('');
    setExpiresAt(Date.now() + (res.expiresIn || 600) * 1000);
    setResendLeft(Math.max(0, res.resendIn ?? 120));
    setNotice(t('resetResent'));
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return setError(t('wrongCode'));
    setBusy(true);
    setError('');
    const res = await verifyResetCode(challenge, code);
    setBusy(false);
    if (!res.ok || !res.ticket) {
      return setError(res.attemptsLeft && res.attemptsLeft > 0
        ? `${res.detail || t('wrongCode')} ${t(res.attemptsLeft === 1 ? 'codeTryOne' : 'codeTriesLeft', { n: res.attemptsLeft })}`
        : res.detail || t('wrongCode'));
    }
    // The password box is only drawn once the address has been proved, so nobody
    // staring at a wrong code is also told their new word was refused.
    setTicket(res.ticket);
    setNotice(res.detail || t('codeVerified'));
    setStep('new');
  };

  const apply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return setError(t('e_nopass'));
    if (password !== again) return setError(t('passwordMismatch'));
    setBusy(true);
    setError('');
    const res = await confirmPasswordReset(challenge, password, ticket, email.trim());
    setBusy(false);
    if (!res.ok) return setError(res.detail || t('e_nopass'));
    setStep('done');
    setNotice(t('resetDone'));
    setError('');
  };

  return (
    <div className="login-container">
      <div className="login-content">
        <BrandLogo height={64} className="login-brand" href="/" />
        <h1 className="login-title">{t('forgotTitle')}</h1>
        {/* The whole explanation belongs on the screen that asks for the address.
            Once a code is on its way, the same paragraph over the notice that says
            a code is on its way is two sentences about one thing. */}
        {step === 'ask' ? <p className="auth-code-detail">{t('forgotDetail')}</p> : null}

        {step === 'ask' ? (
          <form onSubmit={send} noValidate>
            <input
              className="login-input"
              type="email"
              name="exposing-email"
              autoComplete="email"
              placeholder={t('email')}
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
            {db.settings.turnstileSiteKey ? (
              <Turnstile
                siteKey={db.settings.turnstileSiteKey}
                attempt={check}
                theme="dark"
                onToken={setCfToken}
                onFailed={message => setError(message)}
              />
            ) : null}
            {error ? <p className="signup-error" role="alert">{error}</p> : null}
            {notice ? <p className="auth-notice" role="status">{notice}</p> : null}
            <button type="submit" className={`login-submit ${email.trim() && !busy ? 'active' : ''}`} disabled={!email.trim() || busy}>
              {busy ? t('checking') : t('sendCode')}
            </button>
          </form>
        ) : null}

        {step === 'code' ? (
          <form onSubmit={verify} noValidate>
            {notice ? <p className="auth-notice" role="status">{notice}</p> : null}
            <p className="auth-code-hint">{t('codeSentTo', { email })}</p>
            <input
              className="login-input auth-code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              aria-label={t('codeTitle')}
              value={code}
              disabled={busy}
              onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            <p className="auth-code-meta">
              {expiresLeft > 0 ? `${t('codeExpiresIn')} ${clock(expiresLeft)}` : t('codeExpired')}
            </p>
            {error ? <p className="signup-error" role="alert">{error}</p> : null}
            <button type="submit" className={`login-submit ${code.length === 6 && !busy ? 'active' : ''}`} disabled={code.length !== 6 || busy}>
              {busy ? t('checking') : t('confirm')}
            </button>
            <div className="auth-code-actions">
              <button type="button" className="auth-code-link" disabled={resendLeft > 0 || busy} onClick={() => void resend()}>
                {resendLeft > 0 ? `${t('resendCode')} ${t('resendWait', { time: clock(resendLeft) })}` : t('resendCode')}
              </button>
              <button type="button" className="auth-code-link" onClick={() => { setStep('ask'); setChallenge(''); setCode(''); setError(''); setNotice(''); setResendLeft(0); }}>
                {t('backToLogin')}
              </button>
            </div>
          </form>
        ) : null}

        {step === 'new' ? (
          <form onSubmit={apply} noValidate>
            <p className="auth-notice" role="status">{notice}</p>
            <input
              className="login-input"
              type="password"
              name="exposing-new-password"
              autoComplete="new-password"
              placeholder={t('newPassword')}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
            <input
              className="login-input"
              type="password"
              name="exposing-new-password-again"
              autoComplete="new-password"
              placeholder={t('confirmPassword')}
              value={again}
              onChange={e => setAgain(e.target.value)}
            />
            {error ? <p className="signup-error" role="alert">{error}</p> : null}
            <button
              type="submit"
              className={`login-submit ${password && again && !busy ? 'active' : ''}`}
              disabled={!password || !again || busy}
            >
              {busy ? t('checking') : t('setPassword')}
            </button>
            <div className="auth-code-actions">
              <button type="button" className="auth-code-link" onClick={() => router.push('/login')}>{t('backToLogin')}</button>
            </div>
          </form>
        ) : null}

        {step === 'done' ? (
          <div className="auth-code" role="group" aria-label={t('passwordChanged')}>
            <b className="auth-code-title">{t('passwordChanged')}</b>
            <p className="auth-code-detail">{notice}</p>
            <div className="auth-code-actions">
              <button type="button" className="auth-code-link" onClick={() => router.push('/login')}>{t('signIn')}</button>
            </div>
          </div>
        ) : null}

        <p className="login-footer">
          {t('haveAccount')}{' '}
          <a href="/login" onClick={e => { e.preventDefault(); router.push('/login'); }}>{t('signIn')}</a>
        </p>
        <nav className="auth-legal" aria-label="Legal">
          <a href="/legal/privacy">{t('privacy')}</a>
          <a href="/legal/terms">{t('terms')}</a>
        </nav>
      </div>
    </div>
  );
}
