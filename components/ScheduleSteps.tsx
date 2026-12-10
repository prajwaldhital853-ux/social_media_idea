'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  NPT_ZONE_LABEL, clockLabel, dayLabel, nptAt, nptDayStart, nptOf, nptOn, waitLabel, whenLabel,
} from '@/lib/schedule';

// A date and a time, taken one step at a time.
//
// The composer's first job is publishing, so "Post now" is what a reader finds switched on
// and nothing about this box appears until they ask to wait. After that it is three
// questions in order: which day, what time, and is that the minute you meant. The calendar
// is drawn rather than left to a `datetime-local` field because the field hides the days a
// member is not allowed to pick, and because a phone answers it with a wheel a thumb cannot
// aim at.
//
// Every cell here is a Kathmandu date and hour, so the box reads the same on a phone whose
// clock is set somewhere else.

const DAY = 86400000;
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
const STEPS = ['Date', 'Time', 'Confirm'];

const startOfDay = nptDayStart;
const on = nptOn;

/** The next legal minute on the Nepal clock, so a fresh pick is never refused. */
const firstSlot = (min: number) => {
  const p = nptOf(min);
  const up = MINUTES.find(x => x > p.minute) ?? 0;
  return nptAt(p.year, p.month, p.day, p.hour + (up === 0 && p.minute !== 0 ? 1 : 0), up);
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
  const [hour, setHour] = useState(nptOf(seed).hour);
  const [minute, setMinute] = useState(nptOf(seed).minute);
  const [month, setMonth] = useState(() => {
    const p = nptOf(startOfDay(value || min));
    return { year: p.year, month: p.month };
  });

  // The window moves while a composer is left open, so a minute that has since gone by is
  // pushed forward rather than being handed to the server for a refusal.
  useEffect(() => {
    if (day === null || day >= startOfDay(min)) return;
    const next = startOfDay(min);
    setDay(next);
    const p = nptOf(next);
    setMonth({ year: p.year, month: p.month });
    setHour(nptOf(min).hour);
    setMinute(nptOf(min).minute);
  }, [day, min]);

  const instant = day === null ? 0 : on(day, hour, minute);

  const pickDay = (ms: number) => {
    setDay(ms);
    // A day that is today cannot wear a minute the clock has already spent.
    if (on(ms, hour, minute) < min) {
      const p = nptOf(min);
      setHour(p.hour);
      setMinute(p.minute);
    }
    setStep(1);
  };

  const pickHour = (h: number) => {
    setHour(h);
    if (day !== null && on(day, h, minute) < min) setMinute(nptOf(min).minute);
  };

  const commitTime = () => {
    if (day === null) { setStep(0); return; }
    onChange(Math.min(Math.max(instant, min), max));
    setStep(2);
  };

  const days = useMemo(() => {
    const lead = nptOf(nptAt(month.year, month.month, 1)).weekday;
    const count = nptOf(nptAt(month.year, month.month + 1, 0)).day;
    const out: (number | null)[] = Array.from({ length: lead }, () => null);
    for (let d = 1; d <= count; d += 1) out.push(nptAt(month.year, month.month, d));
    return out;
  }, [month]);

  const monthSpan = (offset: number) => {
    const first = nptAt(month.year, month.month + offset, 1);
    const last = nptAt(month.year, month.month + offset + 1, 0) + DAY - 1;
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
      <p className="ss-zone">{NPT_ZONE_LABEL}</p>

      {step === 0 && (
        <div className="ss-panel">
          <div className="ss-month-head">
            <button
              type="button"
              className="ss-nav"
              aria-label="Previous month"
              disabled={!canBack}
              onClick={() => setMonth(m => {
                const p = nptOf(nptAt(m.year, m.month - 1, 1));
                return { year: p.year, month: p.month };
              })}
            >‹</button>
            <b className="ss-month-title">{`${MONTHS[month.month]} ${month.year}`}</b>
            <button
              type="button"
              className="ss-nav"
              aria-label="Next month"
              disabled={!canFwd}
              onClick={() => setMonth(m => {
                const p = nptOf(nptAt(m.year, m.month + 1, 1));
                return { year: p.year, month: p.month };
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
                  {nptOf(ms).day}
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
