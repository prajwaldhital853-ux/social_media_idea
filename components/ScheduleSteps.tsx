'use client';

import { useEffect, useMemo, useState } from 'react';
import { clockLabel, dayLabel, waitLabel, whenLabel } from '@/lib/schedule';

// A date and a time, taken one step at a time.
//
// The composer's first job is publishing, so "Post now" is what a reader finds switched on
// and nothing about this box appears until they ask to wait. After that it is three
// questions in order: which day, what time, and is that the minute you meant. The calendar
// is drawn rather than left to a `datetime-local` field because the field hides the days a
// member is not allowed to pick, and because a phone answers it with a wheel a thumb cannot
// aim at.

const DAY = 86400000;
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const STEPS = ['Date', 'Time', 'Confirm'];

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const on = (dayMs: number, hour: number, minute: number) => {
  const d = new Date(dayMs);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
};

/** The next quarter hour the server would still accept, so a fresh pick is never illegal. */
const firstSlot = (min: number) => {
  const d = new Date(min);
  d.setSeconds(0, 0);
  const m = d.getMinutes();
  const up = MINUTES.find(x => x > m) ?? 0;
  if (up === 0 && m !== 0) d.setHours(d.getHours() + 1);
  d.setMinutes(up);
  return d.getTime();
};

const hourLabel = (h: number) => clockLabel(on(startOfDay(Date.now()), h, 0)).replace(':00', '');

interface Props {
  /** The instant picked so far. Zero means the reader has only opened the box. */
  value: number;
  min: number;
  max: number;
  onChange: (ms: number) => void;
  /** The step 3 door, which is the one that actually writes. */
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** Step 3 words. The waiting shelf re-times a post it already placed, so it says "Save". */
  confirmLabel?: string;
}

export default function ScheduleSteps({
  value, min, max, onChange, onConfirm, onCancel, busy = false, confirmLabel = '',
}: Props) {
  const seed = value >= min ? value : firstSlot(min);
  const [step, setStep] = useState(value ? 2 : 0);
  const [day, setDay] = useState<number | null>(value ? startOfDay(value) : null);
  const [hour, setHour] = useState(new Date(seed).getHours());
  const [minute, setMinute] = useState(new Date(seed).getMinutes());
  const [month, setMonth] = useState(() => {
    const d = new Date(startOfDay(value || min));
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  // The window moves while a composer is left open, so a minute that has since gone by is
  // pushed forward rather than being handed to the server for a refusal.
  useEffect(() => {
    if (day === null || day >= startOfDay(min)) return;
    const next = startOfDay(min);
    setDay(next);
    setMonth({ year: new Date(next).getFullYear(), month: new Date(next).getMonth() });
    setHour(new Date(min).getHours());
    setMinute(new Date(min).getMinutes());
  }, [day, min]);

  const instant = day === null ? 0 : on(day, hour, minute);

  const pickDay = (ms: number) => {
    setDay(ms);
    // A day that is today cannot wear a minute the clock has already spent.
    if (on(ms, hour, minute) < min) {
      const d = new Date(min);
      setHour(d.getHours());
      setMinute(d.getMinutes());
    }
    setStep(1);
  };

  const pickHour = (h: number) => {
    setHour(h);
    if (day !== null && on(day, h, minute) < min) setMinute(new Date(min).getMinutes());
  };

  const commitTime = () => {
    if (day === null) { setStep(0); return; }
    onChange(Math.min(Math.max(instant, min), max));
    setStep(2);
  };

  const days = useMemo(() => {
    const first = new Date(month.year, month.month, 1);
    const lead = first.getDay();
    const count = new Date(month.year, month.month + 1, 0).getDate();
    const out: (number | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= count; d += 1) out.push(new Date(month.year, month.month, d).getTime());
    return out;
  }, [month]);

  const monthSpan = (offset: number) => {
    const first = new Date(month.year, month.month + offset, 1).getTime();
    const last = new Date(month.year, month.month + offset + 1, 0).getTime() + DAY - 1;
    return { first, last };
  };
  /** A month with no legal day left is a shut door, not a missing one. */
  const canBack = monthSpan(-1).last >= startOfDay(min);
  const canFwd = monthSpan(1).first <= max;

  return (
    <div className="ss-box">
      <div className="ss-top">
        <div className="ss-pills" role="group" aria-label="Schedule steps">
          {STEPS.map((label, i) => {
            const done = day !== null && (i === 0 || (i === 1 && instant >= min));
            return (
              <button
                key={label}
                type="button"
                className={`ss-pill${step === i ? ' on' : ''}${done && step !== i ? ' done' : ''}`}
                disabled={i === 2 || (i === 1 && day === null)}
                aria-current={step === i ? 'step' : undefined}
                onClick={() => setStep(i)}
              >
                <i>{i + 1}</i>{label}
              </button>
            );
          })}
        </div>
        <button type="button" className="ss-cancel" onClick={onCancel}>Cancel</button>
      </div>

      {step === 0 && (
        <div className="ss-panel">
          <div className="ss-month-head">
            <button
              type="button"
              className="ss-nav"
              aria-label="Previous month"
              disabled={!canBack}
              onClick={() => setMonth(m => {
                const d = new Date(m.year, m.month - 1, 1);
                return { year: d.getFullYear(), month: d.getMonth() };
              })}
            >‹</button>
            <b className="ss-month-title">{`${MONTHS[month.month]} ${month.year}`}</b>
            <button
              type="button"
              className="ss-nav"
              aria-label="Next month"
              disabled={!canFwd}
              onClick={() => setMonth(m => {
                const d = new Date(m.year, m.month + 1, 1);
                return { year: d.getFullYear(), month: d.getMonth() };
              })}
            >›</button>
          </div>
          <div className="ss-week">
            {WEEK.map((w, i) => <span key={`${w}${i}`}>{w}</span>)}
          </div>
          <div className="ss-grid" role="grid" aria-label="Choose a day">
            {days.map((ms, i) => ms === null
              ? <span key={`e${i}`} className="ss-blank" />
              : (
                <button
                  key={ms}
                  type="button"
                  className={`ss-day${ms === day ? ' on' : ''}`}
                  disabled={!(ms + DAY > min && ms <= max)}
                  onClick={() => pickDay(ms)}
                >
                  {new Date(ms).getDate()}
                </button>
              ))}
          </div>
          <p className="ss-hint">{`Pick a day. A post can wait up to ${Math.max(1, Math.round((max - Date.now()) / DAY))} days.`}</p>
        </div>
      )}

      {step === 1 && day !== null && (
        <div className="ss-panel">
          <b className="ss-sub">{dayLabel(day)}</b>
          <span className="ss-caption">Hour</span>
          <div className="ss-grid ss-chips">
            {HOURS.map(h => (
              <button
                key={h}
                type="button"
                className={`ss-chip${h === hour ? ' on' : ''}`}
                disabled={!(on(day, h, 0) >= min && on(day, h, 0) <= max)}
                onClick={() => pickHour(h)}
              >
                {hourLabel(h)}
              </button>
            ))}
          </div>
          <span className="ss-caption">Minute</span>
          <div className="ss-grid ss-chips">
            {MINUTES.map(m => (
              <button
                key={m}
                type="button"
                className={`ss-chip${m === minute ? ' on' : ''}`}
                disabled={!(on(day, hour, m) >= min && on(day, hour, m) <= max)}
                onClick={() => setMinute(m)}
              >
                {String(m).padStart(2, '0')}
              </button>
            ))}
          </div>
          <button type="button" className="ss-go" onClick={commitTime}>Review</button>
        </div>
      )}

      {step === 2 && (
        <div className="ss-panel">
          <b className="ss-read">{whenLabel(instant || value)}</b>
          <span className="ss-wait">{`${waitLabel(instant || value)} · the site publishes it, so you can close this tab`}</span>
          <button type="button" className="ss-go" disabled={busy} onClick={onConfirm}>
            {confirmLabel || `Schedule post${instant ? ` for ${clockLabel(instant)}` : ''}`}
          </button>
          <button type="button" className="ss-ghost" onClick={() => setStep(1)}>Change the time</button>
        </div>
      )}
    </div>
  );
}
