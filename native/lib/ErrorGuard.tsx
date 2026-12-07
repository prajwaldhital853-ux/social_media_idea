import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApp } from './AppContext';

/**
 * Why this file exists.
 *
 * A release build of this app had no way to survive an unexpected error: React hands a
 * render-time exception to the global error handler, that handler tells the OS the
 * exception is fatal, and the OS ends the process. What the member saw was the app
 * closing — mid-scroll, mid-send, with nothing said about why. Every part below turns that
 * disappearance into a page that still opens.
 *
 * Three parts:
 *  - the handler: an async error (a timer, a native callback, a rejected bridge call) is
 *    written down instead of being allowed to end the app;
 *  - the boundary: a render error swaps the broken page for a card that says so and lets
 *    the reader walk out of it;
 *  - the notebook: the last few of either are kept on the phone, so a report can say what
 *    happened instead of "it closed".
 */

const KEY = 'exposing.native.errors';
const KEEP = 12;
/** How many of the twelve a fall is allowed to leave behind for the trail that led to it. */
const STEP_KEEP = 4;
const DEEP = 900;

export interface ErrorNote {
  at: number;
  message: string;
  route: string;
  stack: string;
  kind: 'render' | 'async';
  /** A mark of where the reader was standing, rather than something that went wrong. */
  step?: boolean;
}

let notes: ErrorNote[] = [];
let loaded: Promise<ErrorNote[]> | null = null;
let route = '';

/** The page the reader was standing on, so a note says where it happened. */
export function noteRoute(path: string): void {
  route = path || route;
}

/**
 * A step, written into the same notebook as an error.
 *
 * A process the phone ends leaves nothing for this file to catch: no boundary saw a throw
 * and no handler was asked. A mark made before a move and one made after it turn that
 * silence into an answer — the pair that opens without closing names the step the app died
 * inside, and the two stamps say how long it was standing there.
 */
export function noteStep(message: string): void {
  record({ at: Date.now(), message: `step: ${message}`.slice(0, 300), route, stack: '', kind: 'async', step: true });
}

function one(error: unknown, kind: ErrorNote['kind']): ErrorNote {
  const e = error instanceof Error ? error : new Error(String(error));
  const line = `${e.name || 'Error'}: ${e.message || 'unknown'}`;
  const tail = (e.stack || '').replace(/\s+$/, '');
  return {
    at: Date.now(),
    message: line.slice(0, 300),
    route,
    stack: (tail || line).slice(-DEEP),
    kind,
  };
}

/**
 * The buffer is kept in memory and written behind the note. The write is `void`-ed on
 * purpose: a notebook that can throw while the app is already failing is a worse failure
 * than a notebook that loses its oldest entries.
 */
function record(note: ErrorNote): void {
  if (!note.step) {
    // A fall outranks the trail that led to it. Walking a profile writes a mark every time
    // a picture opens and closes, and without this the dozen slots fill with steps and the
    // one thing worth reading is the first to be thrown away.
    const steps = notes.filter(n => n.step);
    if (steps.length > STEP_KEEP) {
      const cut = new Set(steps.slice(0, steps.length - STEP_KEEP));
      notes = notes.filter(n => !cut.has(n));
    }
  }
  notes = [...notes.slice(-(KEEP - 1)), note];
  void AsyncStorage.setItem(KEY, JSON.stringify(notes)).catch(() => { /* the note stays in memory */ });
}

/** The newest few problems, oldest first. Read by the Settings page. */
export async function recentErrors(): Promise<ErrorNote[]> {
  if (loaded) return loaded;
  loaded = (async () => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      const rows = raw ? (JSON.parse(raw) as unknown) : [];
      const kept = Array.isArray(rows)
        ? rows.filter((row): row is ErrorNote => !!row && typeof (row as ErrorNote).message === 'string')
        : [];
      notes = kept.slice(-KEEP);
    } catch {
      // A notebook this app cannot read is one worth throwing away: the next write
      // replaces the file rather than failing on top of it.
      notes = [];
      void AsyncStorage.removeItem(KEY).catch(() => { /* nothing left to do */ });
    }
    return notes;
  })();
  return loaded;
}

export async function clearErrors(): Promise<void> {
  notes = [];
  loaded = Promise.resolve(notes);
  try {
    await AsyncStorage.removeItem(KEY);
  } catch {
    // A storage failure only means the old notes are still there for the next read.
  }
}

type Handler = (error: unknown, isFatal: boolean) => void;

interface ErrorUtilsLike {
  getGlobalHandler(): Handler | undefined | null;
  setGlobalHandler(fun: Handler): void;
}

let installed = false;

/**
 * The last line before the OS.
 *
 * `global.ErrorUtils` is the handle React Native uses to install its own exception
 * reporter, so taking it over is the only place that catches what a boundary cannot see: a
 * throw inside a timer, inside an event the native side fired, or inside a module that
 * failed while loading.
 *
 * A dev build still runs the original handler, because a red screen that never appears
 * makes the app impossible to debug. A release build keeps the report and leaves the
 * process alone: a page missing one number beats an app that is gone.
 */
export function installErrorGuard(): void {
  if (installed) return;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils || typeof utils.setGlobalHandler !== 'function') return;
  installed = true;
  const prior = utils.getGlobalHandler();
  utils.setGlobalHandler((error: unknown, isFatal: boolean) => {
    try {
      record(one(error, 'async'));
    } catch {
      // Nothing is left to fall back on; the error is already the problem.
    }
    if (!__DEV__) return;
    try {
      if (typeof prior === 'function') prior(error, isFatal);
    } catch {
      // The dev reporter failed; the note is already written.
    }
  });
}

installErrorGuard();

interface BoundaryProps {
  children: ReactNode;
  /** Changing this clears the card: it is the route the reader is standing on. */
  resetKey?: string;
  /** The way out for a page that fails again the moment it is retried. */
  onEscape?: () => void;
}

interface BoundaryState {
  problem: ErrorNote | null;
}

/**
 * The page that replaces a broken page.
 *
 * Only the tree inside this component is lost when it throws. A reel that cannot be
 * drawn, a thread whose last row came back shaped wrong — the card appears where the page
 * was, and the rail, the bell and the rest of the app stay mounted behind it.
 */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { problem: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { problem: one(error, 'render') };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const note = one(error, 'render');
    note.stack = `${note.stack}\n${(info.componentStack || '').slice(-DEEP)}`.slice(-(DEEP * 2));
    record(note);
  }

  componentDidUpdate(prev: BoundaryProps): void {
    if (this.state.problem && prev.resetKey !== this.props.resetKey) this.setState({ problem: null });
  }

  render(): ReactNode {
    return this.state.problem
      ? (
        <Failure
          note={this.state.problem}
          onRetry={() => this.setState({ problem: null })}
          onEscape={this.props.onEscape
            ? () => {
              // Cleared before the walk, so a page that fails again on arrival is caught as
              // a fresh failure rather than left behind as a card nobody can leave.
              this.setState({ problem: null });
              this.props.onEscape?.();
            }
            : undefined}
        />
      )
      : this.props.children;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A note shrunk to the one line a member would recognise. */
export function brief(note: ErrorNote): string {
  return (note.message || 'Something went wrong').replace(/^Error:\s*/i, '');
}

/**
 * The stamp, written out rather than through `Intl`.
 *
 * A Hermes build ships without the locale data a format argument needs — the same reason
 * `lib/feed.ts` counts its own months — and a note page that threw while naming the hour
 * would be a second crash standing where the first one was reported.
 */
export function whenNote(stamp: number): string {
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return '';
  const hour = d.getHours();
  const clock = `${hour % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${hour < 12 ? 'am' : 'pm'}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()] || ''} ${clock}`;
}

function Failure({ note, onRetry, onEscape }: { note: ErrorNote; onRetry: () => void; onEscape?: () => void }) {
  const { theme, t } = useApp();
  return (
    <View style={[st.wrap, { backgroundColor: theme.paper }]}>
      <View style={st.box}>
        <Text allowFontScaling={false} style={[st.head, { color: theme.ink }]}>{t('crashTitle')}</Text>
        <Text allowFontScaling={false} style={[st.body, { color: theme.muted }]}>{t('crashBody')}</Text>
        <View style={[st.detail, { borderColor: theme.line }]}>
          <Text allowFontScaling={false} numberOfLines={2} style={[st.detailText, { color: theme.ink }]}>
            {brief(note)}
          </Text>
          {!!note.route && (
            <Text allowFontScaling={false} numberOfLines={1} style={[st.route, { color: theme.muted }]}>
              {note.route}
            </Text>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('crashRetry')}
          onPress={onRetry}
          style={({ pressed }) => [st.cta, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
        >
          <Text allowFontScaling={false} style={[st.ctaText, { color: theme.onBrand }]}>{t('crashRetry')}</Text>
        </Pressable>
        {!!onEscape && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('crashHome')}
            onPress={onEscape}
            style={({ pressed }) => [st.exit, { borderColor: theme.line }, pressed ? st.exitPressed : null]}
          >
            <Text allowFontScaling={false} style={[st.exitText, { color: theme.ink }]}>{t('crashHome')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/**
 * The notebook opened from Settings lives in `app/problems.tsx`. A member who says "the app
 * closed" can read more off that page than off memory, and nothing here is ever sent
 * anywhere on the app's own account.
 */

const st = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  box: { width: '100%', maxWidth: 380 },
  head: { fontSize: 19, fontWeight: '700', marginBottom: 8 },
  body: { fontSize: 14, lineHeight: 21, marginBottom: 14 },
  detail: { borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 18 },
  detailText: { fontSize: 13, lineHeight: 18 },
  route: { fontSize: 12, marginTop: 4 },
  cta: { borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  ctaText: { fontSize: 15, fontWeight: '700' },
  exit: { borderRadius: 10, borderWidth: 1, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  exitText: { fontSize: 14, fontWeight: '600' },
  exitPressed: { opacity: 0.86 },
});
