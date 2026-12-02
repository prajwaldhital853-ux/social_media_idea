import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { useLift } from './AuthScreen';
import type { Theme } from '../lib/theme';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const SHORT = MONTHS.map(name => name.slice(0, 3));
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const daysInMonth = (year: number, month: number) => new Date(year, month, 0).getDate();

/** Today as the box reads it, in the phone's own day rather than UTC's. */
export const todayIso = () => {
  const now = new Date();
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const iso = (y: string, m: string, d: string) => `${y}-${m}-${d}`;

const parts = (value: string) => {
  const [y = '', m = '', d = ''] = (value || '').split('-');
  return { y, m, d };
};

type Seg = 'd' | 'm' | 'y';
type Pane = 'day' | 'month' | 'year';

interface Props {
  value: string;
  onChange: (next: string) => void;
  /** Highest pickable day, yyyy-mm-dd. A birthday form passes today. */
  max?: string;
  invalid?: boolean;
  /** The sign-in pages are dark whatever the phone is set to, so they name their palette. */
  palette?: Theme;
}

/**
 * The site's birthday box, which is not the phone's own date control: three
 * fields that take a tap each, and a sheet that is touched rather than spun.
 */
export default function DatePicker({ value, onChange, max, invalid, palette }: Props) {
  const { theme: current } = useApp();
  const theme = palette ?? current;
  const s = useMemo(() => makeStyles(theme), [theme]);
  const lift = useLift();
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const seed = parts(value);
  const [d, setD] = useState(seed.d);
  const [m, setM] = useState(seed.m);
  const [y, setY] = useState(seed.y);
  const [typed, setTyped] = useState<Seg | ''>('');
  const [pane, setPane] = useState<'' | Pane>('');
  const [view, setView] = useState(() => {
    const now = new Date();
    return { y: Number(seed.y) || now.getFullYear(), m: Number(seed.m) || now.getMonth() + 1 };
  });

  const dRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const mRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const yRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const refs = { d: dRef, m: mRef, y: yRef };
  const written = useRef(value);
  const emit = useRef(onChange);
  emit.current = onChange;

  useEffect(() => {
    if (value === written.current) return;
    const next = parts(value);
    setD(next.d); setM(next.m); setY(next.y);
    written.current = value;
  }, [value]);

  // Three full fields are either a real date or nothing. A day past the end of a
  // short month is pulled back, and half a date is no date.
  useEffect(() => {
    const complete = d.length === 2 && m.length === 2 && y.length === 4;
    if (!complete) {
      if (written.current === '') return;
      written.current = '';
      emit.current('');
      return;
    }
    const month = Number(m);
    const day = Number(d);
    const year = Number(y);
    if (month < 1 || month > 12) return;
    const lastDay = daysInMonth(year, month);
    if (day > lastDay) { setD(pad(lastDay)); return; }
    const next = iso(y, m, d);
    if (next === written.current) return;
    written.current = next;
    emit.current(next);
  }, [d, m, y]);

  const show = (key: Seg) => (key === 'm' && typed !== 'm' && m
    ? (SHORT[Number(m) - 1] || m)
    : key === 'd' ? d : key === 'm' ? m : y);

  const step = (from: Seg, forward: boolean) => {
    const order: Seg[] = ['d', 'm', 'y'];
    const at = order.indexOf(from) + (forward ? 1 : -1);
    if (at < 0 || at >= order.length) return;
    refs[order[at]].current?.focus();
  };

  const enter = (key: Seg) => {
    setTyped(key);
    lift(box.current);
  };

  const type = (key: Seg, limit: number, full: number) => (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, limit);
    // "9" can only mean the ninth day or the ninth month, so it closes the field
    // on its own instead of waiting for a leading zero nobody types.
    const done = digits.length === 1 && Number(digits) > full;
    const next = done ? pad(Number(digits)) : digits;
    if (key === 'd') setD(next); else if (key === 'm') setM(next); else setY(next);
    if (next.length === limit) step(key, true);
  };

  const allowed = (day: number) => {
    if (!day) return false;
    const candidate = iso(pad(view.y, 4), pad(view.m), pad(day));
    if (max && candidate > max) return false;
    return true;
  };

  const pickDay = (day: number) => {
    setD(pad(day)); setM(pad(view.m)); setY(pad(view.y, 4));
    setPane('');
  };

  const shift = (delta: number) => {
    const next = view.m - 1 + delta;
    setView({ y: view.y + Math.floor(next / 12), m: (next % 12 + 12) % 12 + 1 });
  };

  const yearList = (() => {
    const newest = Number(max?.slice(0, 4)) || new Date().getFullYear();
    const top = Math.max(newest, y ? Number(y) : 0);
    const out: number[] = [];
    for (let at = top; at >= 1930; at--) out.push(at);
    return out;
  })();

  const firstWeekday = new Date(view.y, view.m - 1, 1).getDay();
  const last = daysInMonth(view.y, view.m);
  const chosen = y && m && d ? iso(y, m, d) : '';

  return (
    <View>
      <View ref={box} style={[s.box, invalid ? s.boxBad : null]}>
        <TextInput
          ref={dRef}
          style={[s.seg, typed === 'd' ? s.segOn : null]}
          value={d}
          keyboardType="number-pad"
          maxLength={2}
          placeholder="DD"
          placeholderTextColor={theme.muted}
          onFocus={() => enter('d')}
          onBlur={() => setTyped('')}
          onChangeText={type('d', 2, 3)}
        />
        <Text style={s.dot}>/</Text>
        <TextInput
          ref={mRef}
          style={[s.seg, s.segMon, typed === 'm' ? s.segOn : null]}
          value={show('m')}
          keyboardType="number-pad"
          maxLength={3}
          placeholder="Mon"
          placeholderTextColor={theme.muted}
          onFocus={() => enter('m')}
          onBlur={() => setTyped('')}
          onChangeText={type('m', 2, 1)}
        />
        <Text style={s.dot}>/</Text>
        <TextInput
          ref={yRef}
          style={[s.seg, s.segYr, typed === 'y' ? s.segOn : null]}
          value={y}
          keyboardType="number-pad"
          maxLength={4}
          placeholder="YYYY"
          placeholderTextColor={theme.muted}
          onFocus={() => enter('y')}
          onBlur={() => setTyped('')}
          onChangeText={type('y', 4, 9)}
        />
        <Pressable style={s.open} onPress={() => setPane('day')} hitSlop={6}>
          <Icon name="calendar" size={19} color={theme.muted} />
        </Pressable>
      </View>

      <Modal visible={pane !== ''} transparent animationType="fade" onRequestClose={() => setPane('')}>
        <Pressable style={s.backdrop} onPress={() => setPane('')}>
          <Pressable style={s.pop} onPress={(e) => e.stopPropagation()}>
            {pane === 'day' ? (
              <View>
                <View style={s.head}>
                  <Pressable style={s.nav} onPress={() => shift(-1)}>
                    <Icon name="back" size={17} color={theme.muted} />
                  </Pressable>
                  <Pressable style={s.pick} onPress={() => setPane('month')}>
                    <Text style={s.pickText}>{MONTHS[view.m - 1]}</Text>
                  </Pressable>
                  <Pressable style={s.pick} onPress={() => setPane('year')}>
                    <Text style={s.pickText}>{view.y}</Text>
                  </Pressable>
                  <Pressable style={s.nav} onPress={() => shift(1)}>
                    <Icon name="forward" size={17} color={theme.muted} />
                  </Pressable>
                </View>
                <View style={s.week}>
                  {WEEKDAYS.map((w, i) => <Text key={i} style={s.weekText}>{w}</Text>)}
                </View>
                <View style={s.grid}>
                  {Array.from({ length: firstWeekday }, (_, i) => <View key={`b${i}`} style={s.cell} />)}
                  {Array.from({ length: last }, (_, i) => {
                    const day = i + 1;
                    const on = !!chosen && Number(y) === view.y && Number(m) === view.m && Number(d) === day;
                    const okay = allowed(day);
                    return (
                      <Pressable
                        key={day}
                        style={[s.cell, on ? s.cellOn : null, okay ? null : s.cellOff]}
                        disabled={!okay}
                        onPress={() => pickDay(day)}
                      >
                        <Text style={[s.cellText, on ? s.cellTextOn : null, okay ? null : s.cellTextOff]}>
                          {day}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {pane === 'month' ? (
              <View style={s.monGrid}>
                {MONTHS.map((name, i) => (
                  <Pressable
                    key={name}
                    style={[s.cell, s.tall, Number(m) === i + 1 ? s.cellOn : null]}
                    onPress={() => { setM(pad(i + 1)); setView({ y: view.y, m: i + 1 }); setPane('day'); }}
                  >
                    <Text style={[s.cellText, Number(m) === i + 1 ? s.cellTextOn : null]}>{SHORT[i]}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {pane === 'year' ? (
              <ScrollView style={s.years} showsVerticalScrollIndicator={false}>
                <View style={s.monGrid}>
                  {yearList.map(at => (
                    <Pressable
                      key={at}
                      style={[s.cell, at === Number(y) ? s.cellOn : null]}
                      onPress={() => { setY(pad(at, 4)); setView({ y: at, m: view.m }); setPane('day'); }}
                    >
                      <Text style={[s.cellText, at === Number(y) ? s.cellTextOn : null]}>{at}</Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const makeStyles = (theme: Theme) => StyleSheet.create({
  box: {
    flexDirection: 'row', alignItems: 'center', gap: 2, width: '100%',
    borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12,
  },
  boxBad: { borderColor: theme.red },
  seg: {
    minWidth: 0, borderWidth: 0, borderRadius: 6, backgroundColor: 'transparent',
    color: theme.ink, fontSize: 16, fontWeight: '600', textAlign: 'center',
    paddingHorizontal: 2, paddingVertical: 4,
  },
  segOn: { backgroundColor: 'rgba(127,127,127,0.16)' },
  segMon: { width: 52 },
  segYr: { width: 62 },
  dot: { color: theme.muted, fontSize: 14, paddingHorizontal: 1 },
  open: {
    marginLeft: 'auto', width: 38, height: 36, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 16 },
  pop: {
    width: 322, alignSelf: 'center', backgroundColor: theme.surface,
    borderWidth: 1, borderColor: theme.line, borderRadius: 16, padding: 14,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 2, marginBottom: 8 },
  nav: { width: 34, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pick: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 7 },
  pickText: { fontSize: 15.5, fontWeight: '700', color: theme.ink },
  week: { flexDirection: 'row', gap: 3, marginBottom: 4 },
  weekText: { flex: 1, textAlign: 'center', fontSize: 12.5, fontWeight: '700', color: theme.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  monGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cell: {
    width: '13.4%', height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
  },
  tall: { width: '30.6%', height: 46 },
  cellOn: { backgroundColor: theme.brand },
  cellOff: { opacity: 0.4 },
  cellText: { fontSize: 14.5, color: theme.ink, textAlign: 'center' },
  cellTextOn: { color: '#000000', fontWeight: '700' },
  cellTextOff: { color: theme.muted },
  years: { maxHeight: 300 },
});
