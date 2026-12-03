import { useSyncExternalStore } from 'react';

/**
 * New-post counters, one per tab kind, kept outside React on purpose: the page that
 * finds the rows is not the chrome that paints them, and every mounted bar should see
 * the same number. The app finds a batch at once when a screen re-reads page one, so a
 * bump carries its count. A refresh of the page the reader just opened zeroes its
 * counter — that is the whole vocabulary: +N while you are away, gone the moment you
 * look.
 */
export type NewKind = 'feed' | 'reels';

let counts: Record<NewKind, number> = { feed: 0, reels: 0 };
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());

export function bumpNew(kind: NewKind, n = 1): void {
  if (n <= 0) return;
  counts = { ...counts, [kind]: counts[kind] + n };
  emit();
}

export function clearNew(kind: NewKind): void {
  if (!counts[kind]) return;
  counts = { ...counts, [kind]: 0 };
  emit();
}

export function useNewCount(kind: NewKind): number {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    () => counts[kind],
    () => 0,
  );
}
