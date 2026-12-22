'use client';

import { useEffect } from 'react';

export default function ViewportSync() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let frame = 0;
    let last = '';
    const apply = () => {
      const height = viewport?.height || window.innerHeight;
      const top = viewport?.offsetTop || 0;
      const kb = Math.max(0, window.innerHeight - height - top);
      const typing = !!document.activeElement?.matches('textarea, input:not([type="checkbox"]):not([type="file"]):not([type="radio"]):not([type="range"])');
      // The Home Screen install answers the keyboard by moving the page itself. While
      // the composer holds the field, any distance the page has travelled is put back
      // on the same frame it is measured: the thread sizes itself to the band that is
      // really there and scrolls inside its own box, so the page has no business moving.
      const field = document.activeElement;
      const composing = typing && !!field?.closest('.create-post-page');
      if (typing && (root.hasAttribute('data-chat-app') || composing)) {
        const scroller = document.scrollingElement || document.documentElement;
        if (scroller.scrollTop > 0) scroller.scrollTop = 0;
        if (document.body.scrollTop > 0) document.body.scrollTop = 0;
        if (window.scrollY > 0) window.scrollTo(0, 0);
      }
      // The post composer keeps its only publish button at the page's top, so a band
      // that Safari slides down to reach the caret hides that button. The page's own
      // scroller hands over the distance instead: the field is kept inside the band,
      // which leaves Safari nothing to reach for and the header nowhere to go.
      if (composing && field) {
        const box = field.closest('.create-post-body');
        if (box && box.scrollHeight > box.clientHeight) {
          const r = field.getBoundingClientRect();
          const band = viewport?.height || window.innerHeight;
          if (r.bottom > band) box.scrollTop += r.bottom - band;
          else if (r.top < 0 && box.scrollTop > 0) box.scrollTop += r.top;
        }
      }
      const sig = `${height}|${top}|${kb}|${typing}`;
      if (sig !== last) {
        last = sig;
        root.style.setProperty('--visible-height', `${height}px`);
        root.style.setProperty('--visible-top', `${top}px`);
        root.style.setProperty('--keyboard-bottom', `${kb}px`);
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