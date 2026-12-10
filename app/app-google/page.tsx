'use client';

import { useEffect, useRef, useState } from 'react';
import GoogleButton from '@/components/GoogleButton';
import Turnstile from '@/components/Turnstile';

/**
 * The Google door for the phone app.
 *
 * Google's credential is only handed to a page Google already knows, and the app has no
 * such page: the one client id this server verifies against is the website's. So the app
 * opens this address in the browser it trusts, the button runs exactly where it already
 * runs, and the seat the answer carries is sent back through the app's own link. A
 * browser tab is the only place Google lets this happen, so the tab is used rather than
 * fought.
 *
 * The `nonce` is what makes that handover mean something: the app minted it before it
 * left, it comes back on the link, and a link that does not carry the number the app is
 * holding is thrown away.
 *
 * The bot check lives here rather than in the app because this tab is the only place the
 * credential is ever spent, and a widget drawn in the browser the person already trusts
 * answers the question the server asks. The relay is our page, redeployed with the site, so
 * asking it can never strand an installed app the way a shipped build could.
 */
const SCHEME = 'exposing://auth/handoff';

type Step = { kind: 'button' } | { kind: 'code'; challenge: string; hint: string };

export default function AppGooglePage() {
  const nonce = useRef('');
  const device = useRef('');
  const [clientId, setClientId] = useState('');
  const [siteKey, setSiteKey] = useState('');
  const [step, setStep] = useState<Step>({ kind: 'button' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [digits, setDigits] = useState('');
  const [resendIn, setResendIn] = useState(0);
  /** The bot check's answer, read by Google's callback rather than by this render. */
  const [check, setCheck] = useState(0);
  const [answered, setAnswered] = useState('');
  const cfToken = useRef('');
  const setCf = (token: string) => { cfToken.current = token; setAnswered(token); };

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const asked = q.get('nonce') || '';
    if (!/^[0-9a-f]{32}$/.test(asked)) {
      setError('This link has no request behind it. Go back to the app and tap Sign in with Google again.');
      return;
    }
    nonce.current = asked;
    device.current = (q.get('device') || '').slice(0, 80);
    void fetch('/api/meta/', { headers: { Accept: 'application/json' } })
      .then(res => res.json())
      .then(row => {
        if (!row?.googleClientId || row?.features?.googleLogin === false) {
          setError('Google sign-in is not turned on for this server.');
          return;
        }
        setClientId(row.googleClientId);
        setSiteKey(String(row.turnstileSiteKey || ''));
      })
      .catch(() => setError('The server is not answering right now. Wait a moment and try again.'));
  }, []);

  useEffect(() => {
    if (!resendIn) return;
    if (resendIn <= 1) { setResendIn(0); return; }
    const id = setTimeout(() => setResendIn(resendIn - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  /**
   * Sends the seat home and leaves the history of a browser nobody owns out of it.
   *
   * A jump written by the page itself is what a browser is allowed to refuse, and a
   * refused jump is a signed-in reader stranded on a page with no way back to the app.
   * So the link is put on the screen as well: the same address, opened by a tap, which no
   * browser second-guesses.
   */
  const handoff = (parts: Record<string, string>) => {
    const q = new URLSearchParams({ ...parts, nonce: nonce.current });
    const link = `${SCHEME}?${q.toString()}`;
    setSent(link);
    // The link is the fast way home, but a browser may refuse the jump and a phone
    // may have lost the number it holds by the time it answers. The same answer is
    // parked with the server for ten minutes, so the app can claim the seat even
    // when the link never lands.
    void fetch('/api/auth/handoff/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...parts, nonce: nonce.current, device_id: device.current }),
    }).catch(() => { /* the link on the screen is still the first answer */ });
    try {
      window.location.replace(link);
    } catch {
      /* the link on the screen is the answer to a browser that will not jump */
    }
  };

  const takeSeat = async (res: Response): Promise<boolean> => {
    const row = await res.json().catch(() => null) as Record<string, any> | null;
    if (res.status === 202 && row?.challenge) {
      setStep({ kind: 'code', challenge: String(row.challenge), hint: String(row.email_hint || '') });
      setResendIn(Number(row.resend_in) || 0);
      return true;
    }
    if (row?.needs_signup) {
      const pre = row.prefill || {};
      handoff({
        signup: '1',
        email: String(pre.email || ''),
        name: String(pre.name || ''),
        ticket: String(pre.ticket || ''),
      });
      return true;
    }
    if (!res.ok || typeof row?.access !== 'string' || typeof row?.refresh !== 'string') {
      setError(String(row?.detail || 'Google sign-in could not finish. Try again, or sign in with your email.'));
      return true;
    }
    handoff({
      access: row.access,
      refresh: row.refresh,
      csrf: String(row.csrf || ''),
      username: String(row?.user?.username || ''),
    });
    return true;
  };

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Token-Session': '1',
    ...(device.current ? { 'X-Device-Id': device.current } : {}),
  };

  /**
   * Spends the credential, once the card above the button has answered.
   *
   * The chip is dimmed until that card speaks, so a press has nothing to land on. The words
   * stay because Google also hands a credential in from the browser's own account pill,
   * drawn outside this page, where no style of ours can hold it back.
   */
  const signInWith = async (token: string) => {
    if (siteKey && !cfToken.current) {
      setError('Complete the bot check in the box above before tapping the button again.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/google/', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ id_token: token, cf_token: cfToken.current, device_id: device.current }),
      });
      await takeSeat(res);
    } catch {
      setError('The server is not answering right now. Wait a moment and try again.');
    } finally {
      setBusy(false);
      // One press, one answer. Draw the widget again so the next try has a fresh one.
      if (siteKey) { setCf(''); setCheck(n => n + 1); }
    }
  };

  const sendCode = async () => {
    if (step.kind !== 'code' || digits.length < 4) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/otp/', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ challenge: step.challenge, code: digits, device_id: device.current }),
      });
      if (!res.ok) {
        const row = await res.json().catch(() => null) as Record<string, any> | null;
        setError(String(row?.detail || 'That code was not accepted. Check it and try again.'));
        setResendIn(Number(row?.resend_in) || 0);
        return;
      }
      await takeSeat(res);
    } catch {
      setError('The server is not answering right now. Wait a moment and try again.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (step.kind !== 'code' || resendIn) return;
    setBusy(true);
    try {
      const res = await fetch('/api/auth/otp/resend/', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({ challenge: step.challenge, device_id: device.current }),
      });
      const row = await res.json().catch(() => null) as Record<string, any> | null;
      if (!res.ok) setError(String(row?.detail || 'That code could not be sent again yet.'));
      else {
        // A resend retires the row the old challenge named, so the form has to chase
        // the new one or the next confirm reads as an unknown challenge.
        if (row?.challenge) setStep({ ...step, challenge: String(row.challenge) });
        setResendIn(Number(row?.resend_in) || 0);
      }
    } catch {
      setError('The server is not answering right now. Wait a moment and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main style={page}>
      <div style={card}>
        {/* The same lockup the site paints, not a redrawn mark: the phone reads this page
            before it reads the app. */}
        <img
          src="/exposing-logo-dark.png"
          alt="Exposing"
          style={{ height: 64, width: 'auto', marginBottom: 6 }}
        />
        <p style={kicker}>Exposing for Android</p>
        <h1 style={title}>Sign in with Google</h1>
        <p style={lead}>
          Finish here in the browser, then Exposing opens itself with your account already
          signed in. Nothing you type is sent through the app.
        </p>

        {step.kind === 'button' && clientId && !sent ? (
          <>
            {siteKey ? (
              <div style={{ width: '100%', display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
                <Turnstile
                  siteKey={siteKey}
                  attempt={check}
                  theme="dark"
                  onToken={setCf}
                  onFailed={message => setError(message)}
                />
              </div>
            ) : null}
            <GoogleButton
              clientId={clientId}
              onToken={token => { void signInWith(token); }}
              onError={message => setError(message)}
              held={!!siteKey && !answered}
              fallback={<p style={bad}>{busy ? 'Waiting for Google…' : 'Google could not draw its button here. Sign in from the app with your email instead.'}</p>}
            />
          </>
        ) : null}

        {step.kind === 'button' && !clientId && !error && !sent ? <p style={lead}>Loading Google sign-in…</p> : null}

        {sent ? (
          <div style={{ width: '100%' }}>
            <p style={lead}>
              You are signed in. Exposing should be open with your account. If it is not,
              tap once and it comes.
            </p>
            <a href={sent} style={{ ...cta, display: 'block', textDecoration: 'none' }}>
              Open Exposing
            </a>
          </div>
        ) : null}

        {step.kind === 'code' && !sent ? (
          <div style={{ width: '100%' }}>
            <p style={lead}>
              This is a new device, so a code was emailed to you. Type it here to finish and
              the app will open signed in.
            </p>
            <input
              style={input}
              value={digits}
              onChange={e => setDigits(e.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="Code from your email"
            />
            {error ? <p style={bad}>{error}</p> : null}
            <button type="button" style={cta} disabled={busy || digits.length < 4} onClick={() => { void sendCode(); }}>
              Confirm
            </button>
            <button type="button" style={quiet} disabled={busy || resendIn > 0} onClick={() => { void resend(); }}>
              {resendIn > 0 ? `Send another code in ${resendIn}s` : 'Send another code'}
            </button>
          </div>
        ) : null}

        {step.kind !== 'code' && error ? <p style={bad}>{error}</p> : null}

        <p style={foot}>
          The app did not open? Tap the notification from your browser, or come back to
          Google sign-in in Exposing and try once more.
        </p>
      </div>
    </main>
  );
}

const page: React.CSSProperties = {
  minHeight: '100dvh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '28px 18px',
  background: '#101114',
  color: '#F2F3F4',
};
const card: React.CSSProperties = {
  width: '100%',
  maxWidth: 380,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 12,
  textAlign: 'center',
};
const kicker: React.CSSProperties = { margin: 0, fontSize: 12, letterSpacing: 1.4, textTransform: 'uppercase', color: '#8A8F98' };
const title: React.CSSProperties = { margin: 0, fontSize: 26, fontWeight: 800 };
const lead: React.CSSProperties = { margin: '2px 0 10px', fontSize: 14, lineHeight: 1.55, color: '#B9BEC6' };
const bad: React.CSSProperties = { margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.5, color: '#FF8A8F' };
const foot: React.CSSProperties = { marginTop: 18, fontSize: 12.5, lineHeight: 1.5, color: '#8A8F98' };
const input: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', minHeight: 46, borderRadius: 10,
  border: '1px solid #2A2E35', background: '#17191D', color: '#F2F3F4',
  padding: '0 14px', fontSize: 16, letterSpacing: 2, marginBottom: 10,
};
const cta: React.CSSProperties = {
  width: '100%', minHeight: 46, borderRadius: 9999, border: 'none',
  background: '#E40104', color: '#FFFFFF', fontSize: 15, fontWeight: 700, cursor: 'pointer',
};
const quiet: React.CSSProperties = {
  width: '100%', minHeight: 40, marginTop: 8, border: 'none', background: 'transparent',
  color: '#B9BEC6', fontSize: 14, cursor: 'pointer',
};
