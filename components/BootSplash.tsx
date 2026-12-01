'use client';

import { useEffect, useState } from 'react';
import { IC } from '@/lib/icons';

const WORD = 'EXPOSING'.split('');

// The opening inside the native shell: the static splash holds the frame while
// the site loads, then this plays the mark, the word and the dots and hands
// over to the app. The browser never sees it.
export default function BootSplash() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return;
    setShow(true);
    const gone = window.setTimeout(() => setShow(false), 2600);
    return () => window.clearTimeout(gone);
  }, []);

  if (!show) return null;
  return (
    <div className="boot-splash" aria-hidden="true">
      <div className="boot-mark">{IC.logo}</div>
      <div className="boot-word">
        {WORD.map((ch, i) => (
          <span key={i} style={{ animationDelay: `${180 + i * 60}ms` }}>{ch}</span>
        ))}
      </div>
      <div className="boot-dots"><i /><i /><i /></div>
    </div>
  );
}
