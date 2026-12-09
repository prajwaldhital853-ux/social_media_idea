'use client';

import { useEffect } from 'react';
import ModernLogin from '@/components/ModernLogin';
import { THEME_KEY } from '@/lib/utils';

export default function LoginPage() {
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', 'dark');
    return () => {
      const saved = localStorage.getItem(THEME_KEY);
      root.setAttribute('data-theme', saved === 'dark' ? 'dark' : 'light');
    };
  }, []);

  return (
    <>
      {/* Cloudflare's library is asked for while this HTML is still being read. Waiting for
          the site key first puts two round trips in front of the card, and a card that paints
          a beat after the form reads as something late arriving on its own. */}
      <link
        rel="preload"
        as="script"
        href="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      />
      <ModernLogin />
    </>
  );
}
