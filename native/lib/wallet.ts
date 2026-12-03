import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ApiError, api, mediaUrl } from './api';
import { absorbPromos, patchPromoRow } from './promos';

/**
 * The wallet's own rows, kept in one place the way the site keeps them in its store.
 * Three keyset lists (purchases, the ledger, the campaigns) and one config read, because
 * the phone has no shared `db` to fold them into: a screen mounts, asks the door, and the
 * rows it got are what every wallet screen shows until a write or a re-read moves them.
 *
 * Nothing here decides a rule. The desk's answer on each row (`refundable`, `locked_coins`,
 * `proof_asked`) is what the screens read, exactly as on the site, and the ceilings the
 * form quotes come from `/api/meta/` with the site's shipped numbers standing in until it
 * answers.
 */

export interface Ask {
  id: string;
  coins: number;
  /** Rupees, the number the desk divided out. The site prints `NPR {amount}` off it. */
  amount: number;
  method: 'bank' | 'qr';
  reference: string;
  /** Only a locally filed row ever carries a note, exactly as on the site's own type. */
  note?: string;
  screenshot?: string;
  pdf?: string;
  ts: number;
  status: string;
  proofAsked: boolean;
  proofReason: string;
  resubmitted: boolean;
  refundable: boolean;
  refundRequested: boolean;
  refunded: boolean;
  refundRefused: boolean;
  refundSpent: boolean;
  refundPromoPending: boolean;
  refundOtherOpen: boolean;
  locked: number;
}

export interface Entry {
  id: string;
  delta: number;
  kind: string;
  note: string;
  ts: number;
}

export interface Promo {
  id: string;
  targetType: 'post' | 'listing';
  targetId: string;
  packageId: string;
  category: string;
  ageMin: number;
  ageMax: number;
  country: string;
  cities: string[];
  /** Only an approved run has cost anything, which is what the figures say. */
  coins: number;
  budget: number;
  ts: number;
  starts: number;
  ends: number;
  status: string;
  impressions: number;
  clicks: number;
  profileVisits: number;
  messages: number;
  reach?: number;
  cpm?: number | null;
  cpr?: number | null;
  conversionRate?: number | null;
  engagementRate?: number | null;
  quality?: 'above' | 'average' | 'below' | null;
  editedAt: number;
  targetLabel?: string;
}

/** The desk's own coin terms, from `/api/meta/`. */
export interface CoinConfig {
  price: number;
  floor: number;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  qrImage?: string;
}

/** `defaultSettings()` in `lib/seed.ts`, which is what the site renders with first. */
export const SHIPPED_CONFIG: CoinConfig = {
  price: 10,
  floor: 100,
  bankName: 'Nepal Bank Ltd',
  bankAccount: '0120-4455-8891',
  bankHolder: 'Exposing Pvt Ltd',
};

/** The site's own window: ten money rows at a time, which is also the door's page. */
export const WINDOW = 10;

const idOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

const at = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const amount = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isNaN(n) ? 0 : n;
};

/** `mapCoinRequest`, field for field, including the flags only the list endpoint adds. */
export function mapAsk(row: Record<string, any>): Ask {
  return {
    id: idOf(row.id),
    coins: Number(row.coins ?? 0),
    amount: amount(row.amount),
    method: row.method === 'bank' ? 'bank' : 'qr',
    reference: row.reference || '',
    screenshot: mediaUrl(row.screenshot_url) || undefined,
    pdf: mediaUrl(row.pdf_url) || undefined,
    ts: at(row.created_at),
    status: row.status || 'pending',
    proofAsked: !!row.proof_asked,
    proofReason: row.proof_reason || '',
    resubmitted: !!row.resubmitted,
    refundable: !!row.refundable,
    refundRequested: !!row.refund_requested,
    refunded: !!row.refunded,
    refundRefused: !!row.refund_refused,
    refundSpent: !!row.refund_spent,
    refundPromoPending: !!row.refund_promo_pending,
    refundOtherOpen: !!row.refund_other_open,
    locked: Math.round(Number(row.locked_coins) || 0),
  };
}

/** `mapLedger`: a debit is coins leaving, and the note is the desk's own sentence. */
export function mapEntry(row: Record<string, any>): Entry {
  const value = amount(row.amount);
  return {
    id: idOf(row.id),
    delta: row.kind === 'debit' ? -Math.abs(value) : Math.abs(value),
    kind: row.kind === 'debit' ? 'spend' : 'purchase',
    note: row.note || '',
    ts: at(row.created_at),
  };
}

/** `mapPromotion`, including the rates the desk divides for itself. */
export function mapPromo(row: Record<string, any>): Promo {
  const budget = amount(row.budget);
  const rate = (key: string): number | null =>
    row[key] === null || row[key] === undefined ? null : amount(row[key]);
  return {
    id: idOf(row.id),
    targetType: row.target_type === 'listing' ? 'listing' : 'post',
    targetId: idOf(row.target_id),
    packageId: row.package || '',
    category: row.category || '',
    ageMin: Number(row.age_min ?? 13),
    ageMax: Number(row.age_max ?? 65),
    country: row.country || '',
    cities: (Array.isArray(row.cities) ? row.cities : []).map((name: unknown) => String(name)),
    coins: row.starts_at ? budget : 0,
    budget,
    ts: at(row.created_at),
    starts: at(row.starts_at),
    ends: at(row.ends_at),
    status: row.status || 'pending',
    impressions: amount(row.impressions),
    clicks: amount(row.clicks),
    profileVisits: amount(row.profile_visits),
    messages: amount(row.messages),
    reach: row.reach === null || row.reach === undefined ? undefined : amount(row.reach),
    cpm: rate('cpm'),
    cpr: rate('cpr'),
    conversionRate: rate('conversion_rate'),
    engagementRate: rate('engagement_rate'),
    quality: row.quality === 'above' || row.quality === 'average' || row.quality === 'below'
      ? row.quality : null,
    editedAt: at(row.edited_at),
    targetLabel: row.target_label || undefined,
  };
}

interface Shelf<T> {
  rows: T[];
  cursor: string | null;
  /** The walk reached the last row, so nothing more will ever arrive. */
  done: boolean;
  /** An answer came back, so an empty shelf is an empty wallet and not an unread one. */
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

const blank = <T,>(): Shelf<T> => ({ rows: [], cursor: null, done: false, loaded: false, loading: false, error: null });

let asks: Shelf<Ask> = blank<Ask>();
let ledger: Shelf<Entry> = blank<Entry>();
let promos: Shelf<Promo> = blank<Promo>();
let config: CoinConfig = SHIPPED_CONFIG;
let configRead = false;
/** Whose rows these are. A different seat costs a fresh read of everything. */
let seat = '';

const wakes = new Set<() => void>();

function wake(): void {
  for (const fn of [...wakes]) fn();
}

/** Re-renders every wallet screen that is looking at these rows while an answer lands. */
export function useWallet(): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    wakes.add(bump);
    return () => { wakes.delete(bump); };
  }, [bump]);
}

export const askRows = (): Ask[] => asks.rows;
export const ledgerRows = (): Entry[] => ledger.rows;
export const promoRows = (): Promo[] => promos.rows;
export const coinConfig = (): CoinConfig => config;

/**
 * The row's own date, written out rather than through `toLocaleDateString`, since a
 * Hermes build ships without the Intl data a locale argument needs. The site asks for a
 * two-digit day and a short month, and every reader gets the English month name.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const dayStamp = (ts: number): string => {
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]}`;
};

/** The same date without the leading zero, which is how the campaign's end is printed. */
export const shortStamp = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

/** `toLocaleString('en-US')` on a figure, done by hand so grouping survives on the phone. */
export const group = (n: number): string => {
  const sign = n < 0 ? '-' : '';
  const digits = Math.abs(Math.round(n)).toString();
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

/** The seat's own balance, which is the number the header and every cost line answer to. */
export const balanceOf = (who: unknown): number => Math.round(Number((who as { coins?: unknown } | null)?.coins) || 0);

function drop(seatId: string): void {
  if (seat === seatId) return;
  seat = seatId;
  asks = blank<Ask>();
  ledger = blank<Entry>();
  promos = blank<Promo>();
}

/**
 * The desk's terms, read once per seat. A meta read that failed leaves the shipped
 * numbers standing, which is what the member site does too: a page that opened before
 * the answer still quotes yesterday's price rather than nothing.
 */
export async function readConfig(): Promise<CoinConfig> {
  if (configRead) return config;
  configRead = true;
  try {
    const row = await api.get<Record<string, any>>('/api/meta/');
    const bank = (row?.bank || {}) as Record<string, any>;
    config = {
      price: Number(row?.coinPrice ?? SHIPPED_CONFIG.price) || SHIPPED_CONFIG.price,
      floor: Number(row?.minPurchase ?? SHIPPED_CONFIG.floor) || SHIPPED_CONFIG.floor,
      bankName: bank.name ?? '',
      bankAccount: bank.account ?? '',
      bankHolder: bank.holder ?? '',
      qrImage: bank.qr || undefined,
    };
  } catch {
    configRead = false;
  }
  wake();
  return config;
}

type Which = 'asks' | 'ledger' | 'promos';

const DOOR: Record<Which, string> = {
  asks: '/api/wallet/requests/list/',
  ledger: '/api/wallet/',
  promos: '/api/promotions/',
};

const shelfOf = (which: Which): Shelf<any> => (which === 'asks' ? asks : which === 'ledger' ? ledger : promos);

const setShelf = (which: Which, next: Shelf<any>): void => {
  if (which === 'asks') asks = next; else if (which === 'ledger') ledger = next; else promos = next;
};

/**
 * One keyset walk of one wallet list. `deeper` appends the next ten under the rows on
 * screen; a fresh read puts the new rows at the head and keeps what is already there
 * underneath, which is the site's own rule for a list a reader is looking at.
 */
async function walk(which: Which, seatId: string, deeper: boolean): Promise<void> {
  drop(seatId);
  const here = shelfOf(which);
  if (here.loading) return;
  if (deeper && (here.done || !here.cursor)) return;
  setShelf(which, { ...here, loading: true, error: null });
  wake();
  const cursor = deeper ? here.cursor : null;
  try {
    const page = await api.get<{ results?: Record<string, any>[]; next_cursor?: string | null; has_more?: boolean }>(
      DOOR[which],
      cursor ? { cursor } : undefined,
    );
    const mapped = (page?.results || []).map(row => (which === 'asks'
      ? mapAsk(row)
      : which === 'ledger' ? mapEntry(row) : mapPromo(row)));
    const prev = shelfOf(which);
    const rows = deeper
      ? [...prev.rows, ...mapped.filter((r: { id: string }) => !prev.rows.some(x => x.id === r.id))]
      : [...mapped, ...prev.rows.filter(r => !mapped.some((m: { id: string }) => m.id === r.id))];
    setShelf(which, {
      rows,
      cursor: page?.next_cursor || null,
      // A door that hands back no cursor has finished speaking, whatever `has_more` says.
      done: !page?.next_cursor,
      loaded: true,
      loading: false,
      error: null,
    });
    // The campaign list is also what the post menu reads before it offers a door, so a
    // complete page answers both shelves at once. Only a complete one: a partial page would
    // drop a held campaign and hand the reader an Edit button the server then refuses.
    if (which === 'promos' && !page?.next_cursor) absorbPromos(page?.results || []);
  } catch (err) {
    const before = shelfOf(which);
    setShelf(which, {
      ...before,
      loading: false,
      loaded: true,
      error: err instanceof ApiError && err.detail
        ? err.detail
        : 'The wallet could not be read. Pull down to try again.',
    });
  }
  wake();
}

/** Purchases, ledger and campaigns, asked together when a wallet screen opens. */
export function readWallet(seatId: string, opts?: { deeper?: Which | null; force?: boolean }): void {
  const deeper = opts?.deeper || null;
  for (const which of ['asks', 'ledger', 'promos'] as Which[]) {
    if (deeper && deeper !== which) continue;
    const here = shelfOf(which);
    // An open screen that already read the list keeps its rows; only a seat that never
    // asked, or a pull the reader made, costs a fresh walk.
    if (!deeper && !opts?.force && here.loaded) continue;
    void walk(which, seatId, !!deeper);
  }
  void readConfig();
}

/** The next ten of one list, for the seam at its foot. */
export function readMore(which: Which, seatId: string): void {
  void walk(which, seatId, true);
}

/**
 * One list, read again from the top. The site does this on a timer while a purchase waits
 * on the desk, because a decision made in the console should turn the badge over without
 * the reader leaving the page.
 */
export function reRead(which: Which, seatId: string): void {
  void walk(which, seatId, false);
}

export const isReading = (which: Which): boolean => shelfOf(which).loading;
export const readError = (which: Which): string | null => shelfOf(which).error;
export const isLoaded = (which: Which): boolean => shelfOf(which).loaded;
export const hasMore = (which: Which): boolean => !shelfOf(which).done && !!shelfOf(which).cursor;
export const pageCount = (which: Which): number => shelfOf(which).rows.length;

interface ScrollEvent {
  nativeEvent: {
    contentOffset: { y: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  };
}

/**
 * The seam the site puts at the foot of a money list, run off the scroll instead of an
 * IntersectionObserver: the rows already read are revealed ten at a time, and only when the
 * reader has seen all of them does the next page get asked for. A list that grows while the
 * reader is halfway down keeps its place, because the window is a count and not a slice of
 * the server's page.
 *
 * `pending` answers "is this list still filling in", which covers both halves of the wait:
 * the rows on hand being revealed and the next page being on the wire. A foot that stops
 * breathing the moment the reveal ends reads as a finished list while the door is still
 * thinking. `initial` is how many the screen paints before it grows, so a heavy list (the
 * campaign cards each carry nineteen figures) costs less to open.
 */
export function usePaged(seatId: string, which: Which, count: number, initial = WINDOW) {
  useWallet();
  const [limit, setLimit] = useState(initial);
  const [pending, setPending] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const reveal = useCallback(() => {
    if (!seatId || pending || isReading(which)) return;
    if (limit < count) {
      setPending(true);
      timer.current = setTimeout(() => {
        setLimit(l => Math.min(count, l + WINDOW));
        setPending(false);
        timer.current = null;
      }, 180);
      return;
    }
    if (hasMore(which) && !isReading(which)) readMore(which, seatId);
  }, [count, limit, pending, seatId, which]);

  const onScroll = useCallback((event: ScrollEvent) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) reveal();
  }, [reveal]);

  return {
    limit,
    pending: pending || isReading(which),
    hasMore: hasMore(which),
    onScroll,
  };
}

/** The answer the desk gave about one row, folded in without waiting for a re-read. */
export function settleAsk(id: string, patch: Partial<Ask>): void {
  asks = { ...asks, rows: asks.rows.map(r => (r.id === id ? { ...r, ...patch } : r)) };
  wake();
}

export function settlePromo(row: Promo): void {
  promos = {
    ...promos,
    rows: promos.rows.some(p => p.id === row.id)
      ? promos.rows.map(p => (p.id === row.id ? row : p))
      : [row, ...promos.rows],
    loaded: true,
    error: null,
  };
  // The post menu reads the same campaign off its own shelf, so an act taken here has to
  // move there too: an ended run leaves the card free to edit and to be bought again.
  patchPromoRow(row.id, row.status);
  wake();
}

/**
 * The badge painted before the door answers, which is what the site does with pause and
 * resume: the button's own act shows at once, and a refusal puts the old stage back.
 */
export function paintPromo(id: string, patch: Partial<Promo>): Promo | undefined {
  const before = promos.rows.find(p => p.id === id);
  promos = { ...promos, rows: promos.rows.map(p => (p.id === id ? { ...p, ...patch } : p)) };
  wake();
  return before;
}

/**
 * The three writes a campaign's own page makes, with the site's own order of acts: the
 * stage is painted before the door answers so the button reads as answered, and a refusal
 * puts the row back the way it was. The sentence the member hears is the screen's to say.
 */
export async function endPromo(id: string, seatId: string): Promise<void> {
  const row = await api.post<Record<string, any>>(`/api/promotions/${id}/end/`, {});
  settlePromo(mapPromo(row));
  if (seatId) reRead('promos', seatId);
}

export async function stagePromo(id: string, action: 'pause' | 'resume'): Promise<void> {
  const before = paintPromo(id, { status: action === 'pause' ? 'paused' : 'active' });
  try {
    const row = await api.post<Record<string, any>>(`/api/promotions/${id}/${action}/`, {});
    settlePromo(mapPromo(row));
  } catch (err) {
    if (before) settlePromo(before);
    throw err;
  }
}

/** Retarget a campaign the payer still holds; the coin figure is not editable. */
export async function retarget(id: string, patch: Partial<Promo>): Promise<void> {
  const before = paintPromo(id, patch);
  try {
    const row = await api.patch<Record<string, any>>(`/api/promotions/${id}/`, {
      category: patch.category, age_min: patch.ageMin, age_max: patch.ageMax,
      country: patch.country, cities: patch.cities,
    });
    settlePromo(mapPromo(row));
  } catch (err) {
    if (before) settlePromo(before);
    throw err;
  }
}

/**
 * The site's `forgetLists`: a wallet write changed what a list means (an ask was filed,
 * proof replaced a screenshot) and the cheapest honest answer is to read that list again.
 */
export function forgetWallet(which: Which): void {
  setShelf(which, { ...blank<any>(), loading: false });
  wake();
}

/** A seat that ended leaves no money rows behind for the next person. */
export function clearWallet(): void {
  seat = '';
  configRead = false;
  config = SHIPPED_CONFIG;
  asks = blank<Ask>();
  ledger = blank<Entry>();
  promos = blank<Promo>();
  wake();
}

/**
 * Refund eligibility, the way the site reads it off the row. The desk answers whether a
 * purchase fits the rule, but a member who cannot see the door has no way to learn the
 * rule exists, so an approved purchase keeps its button and names the reason instead.
 */
export const refundRules = (rows: Ask[]) => {
  const open = (r: Ask): boolean => !!r.refundRequested && !r.refunded && !r.refundRefused;
  const queueOpen = rows.some(open);
  return {
    queueOpen,
    open,
    closable: (r: Ask): boolean => r.status === 'approved' && !r.refundRequested && !r.refunded && !r.refundRefused,
    askable: (r: Ask): boolean => (r.refundable ?? (r.status === 'approved' && !r.refundRequested && !open(r))) && !queueOpen,
  };
};
