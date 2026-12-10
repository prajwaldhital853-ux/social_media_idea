import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { useApp } from '../lib/AppContext';
import { clockLabel, dayLabel, waitLabel, whenLabel } from '../lib/schedule';

/**
 * A date and a time, taken one step at a time.
 *
 * The composer's first job is publishing, so "Post now" is what a reader finds switched
 * on and nothing about this box appears until they ask to wait. After that it is three
 * questions in order: which day, what time, and is that the minute you meant. The calendar
 * is drawn rather than borrowed because a phone's own picker is a wheel a thumb cannot aim
 * at, and because the days a member is not allowed to pick have to be visible to be refused.
 */

const DAY = 86400000;
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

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
  cell?: number;
  /** Step 3 words. The shelf re-times a post it already placed, so it does not say "schedule". */
  confirmLabel?: string;
}

const STEPS = ['Date', 'Time', 'Confirm'];

export default function ScheduleSteps({
  value, min, max, onChange, onConfirm, onCancel, busy = false, cell = 40, confirmLabel = '',
}: Props) {
  const { theme } = useApp();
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
    if (!day) return;
    if (day < startOfDay(min)) {
      const next = startOfDay(min);
      setDay(next);
      setMonth({ year: new Date(next).getFullYear(), month: new Date(next).getMonth() });
      setHour(new Date(min).getHours());
      setMinute(new Date(min).getMinutes());
    }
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
  /** A month with no legal day left is shown as a door that is shut, not one that is gone. */
  const canBack = monthSpan(-1).last >= startOfDay(min);
  const canFwd = monthSpan(1).first <= max;

  const stepPill = (index: number) => {
    const done = day !== null && (index === 0 || (index === 1 && instant >= min));
    const active = step === index;
    return (
      <Pressable
        key={index}
        accessibilityRole="button"
        accessibilityLabel={STEPS[index]}
        disabled={index === 2 || (index === 1 && day === null)}
        onPress={() => setStep(index)}
        style={({ pressed }) => [s.pill, {
          borderColor: active ? theme.brand : done ? theme.brandRing : theme.line,
          backgroundColor: active ? theme.brand : done ? theme.brandTint : theme.surface,
          opacity: index === 2 ? 1 : (day === null && index === 1) ? 0.45 : (pressed ? 0.88 : 1),
        }]}
      >
        <Text allowFontScaling={false} style={[s.pillText, {
          color: active ? theme.onBrand : done ? theme.brand : theme.muted,
        }]}
        >
          {`${index + 1} ${STEPS[index]}`}
        </Text>
      </Pressable>
    );
  };

  const cellW = cell;

  return (
    <View style={[s.box, { borderColor: theme.line, backgroundColor: theme.surface }]}>
      <View style={s.top}>
        <View style={s.pills}>{[0, 1, 2].map(stepPill)}</View>
        <Pressable accessibilityRole="button" onPress={onCancel} style={s.cancel} hitSlop={6}>
          <Text allowFontScaling={false} style={[s.cancelText, { color: theme.muted }]}>Cancel</Text>
        </Pressable>
      </View>

      {step === 0 && (
        <View style={s.panel}>
          <View style={s.monthHead}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous month"
              disabled={!canBack}
              onPress={() => setMonth(m => {
                const d = new Date(m.year, m.month - 1, 1);
                return { year: d.getFullYear(), month: d.getMonth() };
              })}
              style={({ pressed }) => [s.nav, { borderColor: theme.line, opacity: canBack ? (pressed ? 0.7 : 1) : 0.3 }]}
            >
              <Icon name="chev" size={15} color={theme.ink} style={s.turnLeft} />
            </Pressable>
            <Text allowFontScaling={false} style={[s.monthTitle, { color: theme.ink }]}>
              {`${MONTHS[month.month]} ${month.year}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next month"
              disabled={!canFwd}
              onPress={() => setMonth(m => {
                const d = new Date(m.year, m.month + 1, 1);
                return { year: d.getFullYear(), month: d.getMonth() };
              })}
              style={({ pressed }) => [s.nav, { borderColor: theme.line, opacity: canFwd ? (pressed ? 0.7 : 1) : 0.3 }]}
            >
              <Icon name="chev" size={15} color={theme.ink} />
            </Pressable>
          </View>

          <View style={s.week}>
            {WEEK.map((w, i) => (
              <View key={`${w}${i}`} style={[s.dayCell, { width: cellW }]}>
                <Text allowFontScaling={false} style={[s.weekText, { color: theme.muted }]}>{w}</Text>
              </View>
            ))}
          </View>

          <View style={s.grid}>
            {days.map((ms, i) => {
              if (ms === null) return <View key={`e${i}`} style={[s.dayCell, { width: cellW }]} />;
              const open = ms + DAY > min && ms <= max;
              const chosen = ms === day;
              return (
                <Pressable
                  key={ms}
                  accessibilityRole="button"
                  accessibilityLabel={new Date(ms).toDateString()}
                  disabled={!open}
                  onPress={() => pickDay(ms)}
                  style={({ pressed }) => [s.dayCell, s.dayBtn, {
                    width: cellW,
                    borderColor: chosen ? theme.brand : theme.line,
                    backgroundColor: chosen ? theme.brand : open ? theme.paper : theme.surface,
                    opacity: open ? (pressed ? 0.8 : 1) : 0.35,
                  }]}
                >
                  <Text allowFontScaling={false} style={[s.dayText, { color: chosen ? theme.onBrand : theme.ink }]}>
                    {new Date(ms).getDate()}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>
            {`Pick a day. A post can wait up to ${Math.max(1, Math.round((max - Date.now()) / DAY))} days.`}
          </Text>
        </View>
      )}

      {step === 1 && day !== null && (
        <View style={s.panel}>
          <Text allowFontScaling={false} style={[s.sub, { color: theme.ink }]}>
            {dayLabel(day)}
          </Text>
          <Text allowFontScaling={false} style={[s.caption, { color: theme.muted }]}>Hour</Text>
          <View style={s.grid}>
            {HOURS.map(h => {
              const open = on(day, h, 0) >= min && on(day, h, 0) <= max;
              const chosen = h === hour;
              return (
                <Pressable
                  key={h}
                  accessibilityRole="button"
                  disabled={!open}
                  onPress={() => pickHour(h)}
                  style={({ pressed }) => [s.chip, {
                    width: cellW,
                    borderColor: chosen ? theme.brand : theme.line,
                    backgroundColor: chosen ? theme.brand : open ? theme.paper : theme.surface,
                    opacity: open ? (pressed ? 0.8 : 1) : 0.35,
                  }]}
                >
                  <Text allowFontScaling={false} style={[s.chipText, { color: chosen ? theme.onBrand : theme.ink }]}>
                    {hourLabel(h)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text allowFontScaling={false} style={[s.caption, { color: theme.muted }]}>Minute</Text>
          <View style={s.grid}>
            {MINUTES.map(m => {
              const open = on(day, hour, m) >= min && on(day, hour, m) <= max;
              const chosen = m === minute;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="button"
                  disabled={!open}
                  onPress={() => setMinute(m)}
                  style={({ pressed }) => [s.chip, {
                    width: cellW,
                    borderColor: chosen ? theme.brand : theme.line,
                    backgroundColor: chosen ? theme.brand : open ? theme.paper : theme.surface,
                    opacity: open ? (pressed ? 0.8 : 1) : 0.35,
                  }]}
                >
                  <Text allowFontScaling={false} style={[s.chipText, { color: chosen ? theme.onBrand : theme.ink }]}>
                    {String(m).padStart(2, '0')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={commitTime}
            style={({ pressed }) => [s.go, {
              backgroundColor: theme.brand,
              opacity: pressed || busy ? 0.8 : 1,
            }]}
          >
            <Text allowFontScaling={false} style={[s.goText, { color: theme.onBrand }]}>{'Review'}</Text>
          </Pressable>
        </View>
      )}

      {step === 2 && (
        <View style={s.panel}>
          <Text allowFontScaling={false} style={[s.readWhen, { color: theme.ink }]}>
            {whenLabel(instant || value)}
          </Text>
          <Text allowFontScaling={false} style={[s.readWait, { color: theme.muted }]}>
            {`${waitLabel(instant || value)} · the site publishes it, so the app can be closed`}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={onConfirm}
            style={({ pressed }) => [s.go, {
              backgroundColor: theme.brand,
              opacity: pressed || busy ? 0.8 : 1,
            }]}
          >
            <Text allowFontScaling={false} style={[s.goText, { color: theme.onBrand }]}>
              {confirmLabel || `Schedule post${instant ? ` for ${clockLabel(instant)}` : ''}`}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStep(1)}
            style={({ pressed }) => [s.ghost, { borderColor: pressed ? theme.ink : theme.line }]}
          >
            <Text allowFontScaling={false} style={[s.ghostText, { color: theme.muted }]}>Change the time</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pills: { flex: 1, flexDirection: 'row', gap: 6 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  pillText: { fontSize: 11.5, fontWeight: '800' },
  cancel: { paddingHorizontal: 4 },
  cancelText: { fontSize: 11.5, fontWeight: '600' },
  panel: { gap: 8 },
  monthHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthTitle: { fontSize: 14, fontWeight: '800' },
  nav: {
    width: 30, height: 30, borderRadius: 999, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  turnLeft: { transform: [{ rotate: '180deg' }] },
  week: { flexDirection: 'row' },
  weekText: { fontSize: 10.5, fontWeight: '800', textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dayCell: { alignItems: 'center', justifyContent: 'center', height: 34 },
  dayBtn: { borderWidth: 1, borderRadius: 10 },
  dayText: { fontSize: 13, fontWeight: '700' },
  sub: { fontSize: 12.5, fontWeight: '800' },
  caption: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4, marginTop: 2 },
  chip: {
    borderWidth: 1, borderRadius: 10, height: 34, alignItems: 'center', justifyContent: 'center',
  },
  chipText: { fontSize: 11.5, fontWeight: '700' },
  hint: { fontSize: 11, lineHeight: 15 },
  readWhen: { fontSize: 15, fontWeight: '800' },
  readWait: { fontSize: 12 },
  go: { borderRadius: 999, paddingVertical: 11, alignItems: 'center', marginTop: 2 },
  goText: { fontSize: 13.5, fontWeight: '800' },
  ghost: { borderWidth: 1, borderRadius: 999, paddingVertical: 9, alignItems: 'center' },
  ghostText: { fontSize: 12, fontWeight: '600' },
});
