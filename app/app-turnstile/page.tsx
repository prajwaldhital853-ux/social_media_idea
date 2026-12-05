'use client';

import { useEffect, useRef, useState } from 'react';
import Turnstile from '@/components/Turnstile';

/**
 * The bot check for the phone app.
 *
 * Turnstile is a browser thing: it measures the tab it is drawn in, and a native view
 * has no tab to measure. So the app leaves for one page on the site, the widget runs
 * where it already runs, and the answer comes back on the app's own link. The page is
 * the same address the Google round trip uses for the same reason: a phone is only
 * asked to prove it is a phone inside a browser it already trusts.
 *
 * `nonce` is what makes the handover mean something. The app minted it before it left,
 * it comes back on the link, and a link that does not carry the number the app is
 * holding is thrown away rather than adopted.
 */
const SCHEME = 'exposing://auth/handoff';

export default function AppTurnstilePage() {
  const nonce = useRef('');
  const [siteKey, setSiteKey] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const asked = q.get('nonce') || '';
    if (!/^[0-9a-f]{32}$/.test(asked)) {
      setError('This link has no request behind it. Go back to the app and try signing in again.');
      return;
    }
    nonce.current = asked;
    void fetch('/api/meta/', { headers: { Accept: 'application/json' } })
      .then(res => res.json())
      .then(row => {
        if (!row?.turnstileSiteKey) {
          setError('This server has no bot check turned on, so the app does not need one. Sign in again from the app.');
          return;
        }
        setSiteKey(String(row.turnstileSiteKey));
      })
      .catch(() => setError('The server is not answering right now. Wait a moment and try again.'));
  }, []);

  const onToken = (token: string) => {
    if (!token) return;
    // The answer is good for one check and three hundred seconds, and the app wants it
    // now, so the tab hands it over and stops holding it.
    setDone(true);
    const q = new URLSearchParams({ cf_token: token, nonce: nonce.current });
    window.location.replace(`${SCHEME}?${q.toString()}`);
  };

  return (
    <main style={page}>
      <div style={card}>
        <img
          src="/exposing-logo-dark.png"
          alt="Exposing"
          style={{ height: 64, width: 'auto', marginBottom: 6 }}
        />
        <p style={kicker}>Exposing for Android</p>
        <h1 style={title}>Prove you are not a robot</h1>
        <p style={lead}>
          The app is asking for a sign-in, and this server checks the request came from a
          person. Answer the box below and Exposing opens itself with your attempt already
          carried across.
        </p>

        {siteKey && !done ? (
          <Turnstile
            siteKey={siteKey}
            attempt={attempt}
            theme="dark"
            onToken={onToken}
            onFailed={message => { setError(message); setAttempt(n => n + 1); }}
          />
        ) : null}

        {done ? <p style={good}>Done. Exposing should be opening now.</p> : null}
        {!siteKey && !done && !error ? <p style={lead}>Loading the bot check…</p> : null}
        {error ? <p style={bad}>{error}</p> : null}

        <p style={foot}>
          The app did not open? Come back to it and tap sign in again, or use the site in
          this browser instead.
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
const good: React.CSSProperties = { margin: '10px 0 0', fontSize: 14, fontWeight: 700, color: '#7BE0A0' };
const foot: React.CSSProperties = { marginTop: 18, fontSize: 12.5, lineHeight: 1.5, color: '#8A8F98' };
