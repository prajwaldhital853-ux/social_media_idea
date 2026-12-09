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
 * `quiet=1` is that same handover with the furniture taken out. The app carries this
 * page inside itself in a view nobody can see, so the member never leaves the app and
 * never sees a page about proving they are human. The widget is drawn in
 * `interaction-only` appearance, which paints nothing while the check runs on its own
 * and shows a box only when Cloudflare actually wants a tap; if it does, the app brings
 * this same page forward instead of opening a tab. The words travel home two ways: a
 * message to the view's owner, and the link a browser would follow.
 *
 * `nonce` is what makes the handover mean something. The app minted it before it left,
 * it comes back with the answer, and an answer that does not carry the number the app is
 * holding is thrown away rather than adopted.
 */
const SCHEME = 'exposing://auth/handoff';

declare global {
  interface Window {
    /** The bridge RN WebView hangs on the page's window when a native view is holding it. */
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

export default function AppTurnstilePage() {
  const nonce = useRef('');
  const quiet = useRef(false);
  const [siteKey, setSiteKey] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tone, setTone] = useState('dark');
  /** The sheet colour the app is holding this page in, so the card never opens on white. */
  const [bg, setBg] = useState('');

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const value = q.get('nonce') || '';
    quiet.current = q.get('quiet') === '1';
    const asked = /^[0-9a-f]{32}$/.test(value) ? value : '';
    if (q.get('theme') === 'light') setTone('light');
    const colour = q.get('bg') || '';
    if (/^#[0-9a-fA-F]{6}$/.test(colour)) setBg(colour);
    if (!asked) {
      const note = 'This link has no request behind it. Go back to the app and try signing in again.';
      setError(note);
      if (quiet.current) tell({ kind: 'failed', message: note });
      return;
    }
    nonce.current = asked;
    void fetch('/api/meta/', { headers: { Accept: 'application/json' } })
      .then(res => res.json())
      .then(row => {
        if (!row?.turnstileSiteKey) {
          if (quiet.current) {
            tell({ kind: 'none' });
            return;
          }
          setError('This server has no bot check turned on, so the app does not need one. Sign in again from the app.');
          return;
        }
        setSiteKey(String(row.turnstileSiteKey));
      })
      .catch(() => {
        const note = 'The server is not answering right now. Wait a moment and try again.';
        setError(note);
        if (quiet.current) tell({ kind: 'failed', message: note });
      });
  }, []);

  /**
   * A WebView paints white before a page says anything, and the sheet behind this one is the
   * app's own colour, so the document is painted too rather than only the box inside it.
   */
  useEffect(() => {
    if (!quiet.current || !bg) return;
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
  }, [bg]);

  /**
   * Says out loud when the check has stopped being silent.
   *
   * An interaction-only widget paints an iframe only when it wants a finger on it, so the
   * frame's own height is the whole question. The app is holding this page in a view nobody
   * can see, and this is what tells that view to bring itself forward instead of waiting out
   * its patience over a box that was never going to answer on its own.
   *
   * One painted frame is not yet an ask: Cloudflare draws a verifying sliver on its way to
   * passing a check with no touch at all, and a sheet that flashes up for it is a box that
   * asks a question nobody has to answer. Three samples in a row is a box that is waiting.
   * The height rides along so the app sizes its card to the widget instead of to a guess.
   */
  useEffect(() => {
    if (!quiet.current || !siteKey || done) return undefined;
    let seen = 0;
    let told = -1;
    const tick = setInterval(() => {
      const frame = document.querySelector<HTMLIFrameElement>('.turnstile iframe');
      const h = frame ? Math.round(frame.getBoundingClientRect().height) : 0;
      seen = h > 0 ? seen + 1 : 0;
      // Kept running after the first report: the box Cloudflare swaps into is taller than the
      // checkbox it replaced, and the app sizes its sheet off these numbers.
      if (seen >= 3 && h !== told) {
        told = h;
        tell({ kind: 'needed', h });
      }
    }, 300);
    return () => clearInterval(tick);
  }, [siteKey, done]);

  const onToken = (token: string) => {
    if (!token) return;
    // The answer is good for one check and three hundred seconds, and the app wants it
    // now, so the page hands it over and stops holding it.
    setDone(true);
    if (quiet.current) tell({ kind: 'token', token, nonce: nonce.current });
    const back = new URLSearchParams({ cf_token: token, nonce: nonce.current });
    window.location.replace(`${SCHEME}?${back.toString()}`);
  };

  if (quiet.current) {
    // Nothing but the box. The app owns the frame, the colour and the cancel.
    return (
      <main style={bg ? { ...bare, background: bg } : bare}>
        {siteKey && !done ? (
          <Turnstile
            siteKey={siteKey}
            attempt={attempt}
            theme={tone}
            appearance="interaction-only"
            onToken={onToken}
            onFailed={message => { tell({ kind: 'failed', message }); setAttempt(n => n + 1); }}
          />
        ) : null}
      </main>
    );
  }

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

/** Tells the view that is holding this page, when there is one. */
function tell(row: Record<string, unknown>) {
  try {
    window.ReactNativeWebView?.postMessage(JSON.stringify(row));
  } catch { /* a page with nobody listening says nothing, and the app keeps its own time */ }
}

const bare: React.CSSProperties = {
  minHeight: '100dvh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'transparent',
};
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
