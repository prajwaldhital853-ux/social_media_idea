import { api, setMediaBase } from './api';

/**
 * The server's card, asked for once.
 *
 * Six doors want a piece of `/api/meta/`: the composer's ceilings, the coin shelf, the
 * message switch, Google's client id, the bot check's key and the boot read that names
 * the bucket and the feature flags. Each used to ask for the whole card on its own, and
 * a visitor is counted per address rather than per account — so on a carrier that hands
 * a town one address, one person's cold start spent the minute's reads for everyone else
 * and left the app with no bucket, no limits and no features until it was closed and
 * opened again. One answer is shared, and it is only asked for twice in a minute.
 */
export type Meta = Record<string, unknown>;

const FRESH_MS = 60_000;

let answer: Meta | null = null;
let stamp = 0;
let asking: Promise<Meta | null> | null = null;
/** The bucket's address has already been knocked on once this session. */
let warmed = false;

function take(row: unknown): Meta | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const next = row as Meta;
  answer = next;
  stamp = Date.now();
  setMediaBase(next.mediaBase);
  // The web opens a preconnect to the bucket the moment it mounts; the phone's answer
  // is one cheap read against the same host, so the first card's picture does not pay
  // the DNS and TLS handshake inside the two seconds the reader is already waiting.
  const base = typeof next.mediaBase === 'string' ? next.mediaBase.replace(/\/+$/, '') : '';
  if (base && !warmed) {
    warmed = true;
    void fetch(base, { method: 'HEAD' }).catch(() => { /* a host that will not answer a HEAD still answers files */ });
  }
  return next;
}

/** The card, or the last one that was read. Nothing here throws. */
export function readMeta(): Promise<Meta | null> {
  if (asking) return asking;
  if (answer && Date.now() - stamp < FRESH_MS) return Promise.resolve(answer);
  asking = (async () => {
    try {
      return take(await api.get<unknown>('/api/meta/'));
    } catch {
      // A card that would not come back leaves the caller on the shipped numbers,
      // and the next door to ask makes the trip again.
      return answer;
    } finally {
      asking = null;
    }
  })();
  return asking;
}

/** `features` as the site reads it: only an explicit `false` closes a door. */
export function featuresOf(config: Meta | null): Record<string, boolean> {
  const table = (config?.features || {}) as Record<string, unknown>;
  const next: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(table)) next[key] = value !== false;
  return next;
}
