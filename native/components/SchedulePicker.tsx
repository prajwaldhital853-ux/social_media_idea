import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../lib/AppContext';
import { clockLabel, dayLabel, soonestMs, whenLabel, waitLabel } from '../lib/schedule';

/**
 * A date and a time, chosen by tapping rather than by typing.
 *
 * The site gets the browser's own picker, which a phone gives back as a wheel. Nothing
 * like that exists here, so the three rows are the calendar the app already uses for a
 * birthday: a strip of days, a strip of hours, a strip of minutes, and the chosen minute
 * written out underneath so a reader can see what they actually picked before pressing it.
 *
 * A chip that would land in the past, or past the horizon, is drawn and refused rather
 * than hidden. A control that quietly disappears is a person deciding the feature is
 * broken; a grey chip says why.
 */

const DAY = 86400000;
const MINUTES = [0, 5, 10, 15, 30, 45, 20, 25, 35, 40, 50, 55];
/** The four choices that cover most of what anybody schedules, in the order they get used. */
const PRESETS: { label: string; pick: () => number }[] = [
  { label: 'In an hour', pick: () => Date.now() + 3600000 },
  { label: 'Tonight 8:00', pick: () => {
    const d = new Date(); d.setHours(20, 0, 0, 0); return d.getTime();
  } },
  { label: 'Tomorrow 9:00', pick: () => {
    const d = new Date(Date.now() + DAY); d.setHours(9, 0, 0, 0); return d.getTime();
  } },
  { label: 'Next Monday 9:00', pick: () => {
    const d = new Date();
    d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
    d.setHours(9, 0, 0, 0);
    return d.getTime();
  } },
];

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Round up to the next whole minute, so a defaulted time never reads "7:31.4 pm". */
const ceilMinute = (ms: number) => {
  const d = new Date(ms);
  if (d.getSeconds() || d.getMilliseconds()) d.setMinutes(d.getMinutes() + 1);
  d.setSeconds(0, 0);
  return d.getTime();
};

const on = (dayMs: number, hour: number, minute: number) => {
  const d = new Date(dayMs);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
};

interface Props {
  value: number;
  /** The earliest instant the server will accept, and the latest. */
  min: number;
  max: number;
  onChange: (ms: number) => void;
}

export default function SchedulePicker({ value, min, max, onChange }: Props) {
  const { theme } = useApp();
  const days = useMemo(() => {
    const out: number[] = [];
    const first = startOfDay(min);
    const last = Math.min(startOfDay(max), first + DAY * 29);
    for (let cursor = first; cursor <= last; cursor += DAY) out.push(cursor);
    return out;
  }, [min, max]);

  const picked = new Date(value);
  const dayStart = startOfDay(value);
  const minute = picked.getMinutes();
  const hour = picked.getHours();

  /** A day chip is dead when every minute of it has already been and gone. */
  const dayOpen = (dayMs: number) => on(dayMs, 23, 59) >= min && dayMs <= max;

  const setDay = (dayMs: number) => {
    let next = on(dayMs, hour, minute);
    if (next < min) next = ceilMinute(min);
    if (next > max) next = on(startOfDay(max), Math.min(hour, 23), minute);
    onChange(next);
  };

  const setHour = (next: number) => {
    let at = on(dayStart, next, minute);
    if (at < min) at = ceilMinute(min);
    onChange(Math.min(at, max));
  };

  const step = (delta: number) => {
    const next = value + delta * 60000;
    if (next < min || next > max) return;
    onChange(next);
  };

  const chip = (open: boolean, active: boolean) => [
    s.chip,
    {
      borderColor: active ? theme.brand : theme.line,
      backgroundColor: active ? theme.brand : open ? theme.paper : theme.surface,
      opacity: open ? 1 : 0.45,
    },
  ];

  const ink = (active: boolean) => [s.chipText, { color: active ? theme.onBrand : theme.ink }];

  return (
    <View style={s.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        {PRESETS.map((p) => {
          let at = p.pick();
          if (at < min) at = ceilMinute(min);
          const open = at <= max;
          const active = Math.abs(at - value) < 60000;
          return (
            <Pressable
              key={p.label}
              accessibilityRole="button"
              disabled={!open}
              onPress={() => onChange(at)}
              style={chip(open, active)}
            >
              <Text allowFontScaling={false} style={ink(active)}>{p.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Text allowFontScaling={false} style={[s.caption, { color: theme.muted }]}>Day</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        {days.map((dayMs) => {
          const open = dayOpen(dayMs);
          const active = dayMs === dayStart;
          return (
            <Pressable
              key={dayMs}
              accessibilityRole="button"
              disabled={!open}
              onPress={() => setDay(dayMs)}
              style={chip(open, active)}
            >
              <Text allowFontScaling={false} style={ink(active)}>{dayLabel(dayMs)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Text allowFontScaling={false} style={[s.caption, { color: theme.muted }]}>Hour</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        {Array.from({ length: 24 }, (_, h) => {
          const open = on(dayStart, h, 0) >= min && on(dayStart, h, 59) <= max;
          const active = h === hour;
          return (
            <Pressable
              key={h}
              accessibilityRole="button"
              disabled={!open}
              onPress={() => setHour(h)}
              style={chip(open, active)}
            >
              <Text allowFontScaling={false} style={ink(active)}>{clockLabel(on(dayStart, h, 0)).replace(':00', '')}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Text allowFontScaling={false} style={[s.caption, { color: theme.muted }]}>Minute</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
        {MINUTES.map((m) => {
          const open = on(dayStart, hour, m) >= min && on(dayStart, hour, m) <= max;
          const active = m === minute;
          return (
            <Pressable
              key={m}
              accessibilityRole="button"
              disabled={!open}
              onPress={() => onChange(on(dayStart, hour, m))}
              style={chip(open, active)}
            >
              <Text allowFontScaling={false} style={ink(active)}>{String(m).padStart(2, '0')}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={s.foot}>
        <View style={s.stepper}>
          <Pressable accessibilityRole="button" accessibilityLabel="Five minutes earlier"
            onPress={() => step(-5)} style={[s.step, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text allowFontScaling={false} style={[s.stepText, { color: theme.ink }]}>-5</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Five minutes later"
            onPress={() => step(5)} style={[s.step, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text allowFontScaling={false} style={[s.stepText, { color: theme.ink }]}>+5</Text>
          </Pressable>
        </View>
        <View style={s.read}>
          <Text allowFontScaling={false} style={[s.readWhen, { color: theme.ink }]}>{whenLabel(value)}</Text>
          <Text allowFontScaling={false} style={[s.readWait, { color: theme.muted }]}>{waitLabel(value)}</Text>
        </View>
      </View>
    </View>
  );
}

/** The composer's starting point, kept beside the picker so both agree on the floor. */
export const defaultPlan = (minutes: number) => soonestMs(minutes);

const s = StyleSheet.create({
  wrap: { gap: 6 },
  caption: { fontSize: 11, fontWeight: '700', marginTop: 4, letterSpacing: 0.3 },
  strip: { gap: 6, paddingRight: 12 },
  chip: {
    borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7,
    minWidth: 46, alignItems: 'center',
  },
  chipText: { fontSize: 12.5, fontWeight: '600' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  stepper: { flexDirection: 'row', gap: 6 },
  step: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 8 },
  stepText: { fontSize: 12.5, fontWeight: '700' },
  read: { flex: 1 },
  readWhen: { fontSize: 13, fontWeight: '700' },
  readWait: { fontSize: 11.5, marginTop: 2 },
});
