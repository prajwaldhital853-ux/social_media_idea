'use client';

import { useEffect } from 'react';

/** What this phone's keyboard cost the last time it was up. An installed iOS
 *  WebView moves the whole page to bring a covered field into view and no rule
 *  inside the page can refuse that move, so the field has to be above where the
 *  keyboard lands before the keyboard arrives. The height is not guessed: it is
 *  the one this same browser already reported, remembered for the next tap. */
const KEY = 'exposing-keyboard';

export default function ViewportSync() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    // Android resizes the layout for the keyboard on its own, and a Safari tab is
    // answered by the browser rather than by the page, so both are left exactly as
    // they are. This is for the Home Screen install, which is the only surface that
    // moves the whole page and the only one the client reports it on.
    const iosApp = (/iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
      && ((navigator as Navigator & { standalone?: boolean }).standalone === true
        || window.matchMedia('(display-mode: standalone)').matches);
    let frame = 0;
    let last = '';
    let rest = 0;
    let width = window.innerWidth;
    let cost = 0;
    let heldSince = 0;
    let wasTyping = false;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && saved.w === width && saved.h > 0) cost = saved.h;
    } catch { /* a private window keeps no memory of the keyboard */ }
    const apply = () => {
      const height = viewport?.height || window.innerHeight;
      const top = viewport?.offsetTop || 0;
      const kb = Math.max(0, window.innerHeight - height - top);
      const typing = !!document.activeElement?.matches('textarea, input:not([type="checkbox"]):not([type="file"]):not([type="radio"]):not([type="range"])');
      // The tallest band this screen has shown is the one with no keyboard in it.
      // A turn of the phone is a different screen, so it starts over.
      if (window.innerWidth !== width) { width = window.innerWidth; rest = 0; cost = 0; }
      rest = Math.max(rest, height);
      const loss = Math.max(0, rest - height);
      if (iosApp && typing && loss > 120) {
        cost = loss;
        try { localStorage.setItem(KEY, JSON.stringify({ w: width, h: loss })); } catch { /* not worth a failure */ }
      }
      if (typing && !wasTyping) heldSince = Date.now();
      wasTyping = typing;
      // Held only until the real band is measured, so the box never pays for the
      // keyboard twice, and given up if nothing arrives: a hardware keyboard leaves
      // the band alone and must not be left with a page sized for one that is not there.
      const hold = iosApp && typing && loss <= 8 && cost > 0 && Date.now() - heldSince < 700 ? cost : 0;
      const sig = `${height}|${top}|${kb}|${typing}|${hold}`;
      if (sig !== last) {
        last = sig;
        root.style.setProperty('--visible-height', `${height}px`);
        root.style.setProperty('--visible-top', `${top}px`);
        root.style.setProperty('--keyboard-bottom', `${kb}px`);
        root.style.setProperty('--keyboard-reserve', `${hold}px`);
        root.dataset.typing = typing ? 'true' : 'false';
      }
      return typing;
    };
    const tick = () => {
      frame = 0;
      if (apply()) frame = requestAnimationFrame(tick);
    };
    const measure = () => { if (!frame) frame = requestAnimationFrame(tick); };
    measure();
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    document.addEventListener('focusin', measure);
    document.addEventListener('focusout', measure);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
      document.removeEventListener('focusin', measure);
      document.removeEventListener('focusout', measure);
    };
  }, []);
  return null;
}