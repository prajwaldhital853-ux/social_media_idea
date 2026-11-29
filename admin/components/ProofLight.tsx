'use client';

import { useEffect, useState } from 'react';
import { IC } from '@/lib/icons';

/**
 * Whole steps rather than a free dial: a seat that has blown a receipt up twice
 * knows it is back where it started when the readout says 100% again, which is not
 * true of a magnifier that drifts by fractions under the thumb.
 */
const STEPS = [1, 1.5, 2, 3, 4];

/**
 * The receipt at reading size. The panel on the request page fits a phone screenshot
 * into 340px of a narrow column, and that is exactly where a bank's account number
 * stops being legible, so the picture lifts into its own light with a zoom control
 * and scrolls instead of being clipped by the frame it opened in.
 */
export default function ProofLight({ src, title, onClose }: { src: string; title: string; onClose: () => void }) {
  const [step, setStep] = useState(1);

  // The window is opened from mid-page, over a console that scrolls, so Escape has to
  // reach it from wherever the focus happens to be, and the page behind stays still.
  useEffect(() => {
    const previous = document.body.style.overflow;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === '+' || event.key === '=') setStep(v => Math.min(STEPS.length - 1, v + 1));
      if (event.key === '-' || event.key === '_') setStep(v => Math.max(0, v - 1));
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', key);
    };
  }, [onClose]);

  const scale = STEPS[step];
  const back = () => setStep(v => Math.max(0, v - 1));
  const forward = () => setStep(v => Math.min(STEPS.length - 1, v + 1));

  return (
    <div className="scrim proof-scrim" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="proof-light" role="dialog" aria-modal="true" aria-label={title}>
        <div className="proof-light-head">
          <h2>{title}</h2>
          <div className="proof-tools">
            <button type="button" className="btn ghost tiny" onClick={back} disabled={step === 0} title="Zoom out">
              {IC.minus}<span>Out</span>
            </button>
            <b className="proof-scale">{Math.round(scale * 100)}%</b>
            <button type="button" className="btn ghost tiny" onClick={forward} disabled={step === STEPS.length - 1} title="Zoom in">
              {IC.plus}<span>In</span>
            </button>
            <button type="button" className="btn ghost tiny" autoFocus onClick={onClose}>
              {IC.x}<span>Close</span>
            </button>
          </div>
        </div>
        <div className="proof-stage" data-proof-stage>
          {/* Width, not a transform: a scaled picture leaves its overflow on one side
              unreachable, and a seat that cannot scroll to the far edge of a receipt
              has not been given a zoom. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={title}
            className="proof-large"
            style={{ width: `${scale * 100}%`, maxWidth: 'none' }}
          />
        </div>
        <p className="note row">
          {IC.lock}
          <span>Nothing was downloaded. The same two-minute link, drawn larger.</span>
        </p>
      </div>
    </div>
  );
}
