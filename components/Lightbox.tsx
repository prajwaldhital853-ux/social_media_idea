'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '@/lib/AppContext';
import { useBackClose } from '@/lib/useBackClose';
import { IC } from '@/lib/icons';

export interface LightboxShot { src: string; caption?: string }

/**
 * Full-screen view of one picture, used for a profile photo and a cover.
 * The scrim closes it and the browser back button unwinds it like a page.
 * Hand it the sibling pictures and it becomes a walk through them: the same pill of
 * arrows the listing page uses, the arrow keys on a desk, a sideways swipe on a phone.
 */
export default function Lightbox({ src, caption, onClose, items }: { src: string; caption: string; onClose: () => void; items?: LightboxShot[] }) {
  const { t } = useApp();
  useBackClose(true, onClose);
  const shots = items && items.length > 1 ? items : null;
  const [at, setAt] = useState(() => (shots ? Math.max(0, shots.findIndex(s => s.src === src)) : 0));
  const swipe = useRef<number | null>(null);
  const current = (shots && shots[at]) || { src, caption };

  const move = (delta: number) => {
    if (!shots) return;
    setAt(i => Math.min(shots.length - 1, Math.max(0, i + delta)));
  };

  useEffect(() => {
    if (!shots) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') move(1);
      else if (e.key === 'ArrowLeft') move(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots?.length]);

  return createPortal(
    <div className="lightbox" onClick={onClose} role="dialog" aria-label={current.caption || caption}>
      <button type="button" className="icon-btn lightbox-close" aria-label={t('close')} onClick={onClose}>{IC.x}</button>
      <figure
        className="lightbox-figure"
        onClick={e => e.stopPropagation()}
        onTouchStart={e => { if (shots) swipe.current = e.touches[0].clientX; }}
        onTouchEnd={e => {
          if (swipe.current === null || !shots) return;
          const dx = e.changedTouches[0].clientX - swipe.current;
          swipe.current = null;
          if (Math.abs(dx) < 44) return;
          move(dx < 0 ? 1 : -1);
        }}
      >
        <img className="lightbox-img" src={current.src} alt={current.caption || caption} decoding="async" />
        <figcaption>{current.caption || caption}</figcaption>
      </figure>
      {shots && (
        <div className="lightbox-nav">
          <button type="button" aria-label={t('back')} disabled={at === 0} onClick={() => move(-1)}>{IC.back}</button>
          <span>{at + 1} / {shots.length}</span>
          <button type="button" aria-label={t('next')} disabled={at >= shots.length - 1} onClick={() => move(1)}>{IC.chev}</button>
        </div>
      )}
    </div>,
    document.body,
  );
}
