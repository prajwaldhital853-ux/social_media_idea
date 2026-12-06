'use client';

import { useEffect, useRef } from 'react';
import { renderTurnstile } from '@/lib/turnstile';

/**
 * The bot check sitting on a credential form.
 *
 * No site key means no box and no wait, so a server that has not switched Turnstile on
 * renders this form exactly as it did before. The handlers live in a ref because
 * Cloudflare registers them once per widget while the form's own closures change on
 * every keystroke.
 *
 * `attempt` is the wipe: bump it after a submit and the widget is torn down and drawn
 * again, which is the only way to get a second answer out of a single-use token.
 */
export default function Turnstile({ siteKey, attempt = 0, theme = 'auto', appearance, onToken, onFailed }: {
  siteKey: string;
  attempt?: number;
  theme?: string;
  appearance?: string;
  onToken: (token: string) => void;
  onFailed?: (message: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef({ onToken, onFailed });
  live.current = { onToken, onFailed };

  useEffect(() => {
    if (!siteKey || !box.current) return undefined;
    let alive = true;
    let wipe: (() => void) | undefined;
    // A fresh widget starts with no answer, so the form cannot send the last one.
    live.current.onToken('');
    renderTurnstile(box.current, siteKey, {
      token: token => { if (alive) live.current.onToken(token); },
      error: message => { if (alive) live.current.onFailed?.(message); },
    }, theme, appearance).then(fn => {
      // The script can finish after this effect has already been replaced, and wiping
      // a box that is gone is an exception inside somebody else's loader.
      if (alive) wipe = fn;
      else fn();
    }).catch(() => { if (alive) live.current.onFailed?.('The bot check could not be loaded.'); });
    return () => {
      alive = false;
      if (wipe) wipe();
    };
  }, [siteKey, attempt, theme, appearance]);

  if (!siteKey) return null;
  return <div className="turnstile" ref={box} />;
}
