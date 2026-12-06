import AsyncStorage from '@react-native-async-storage/async-storage';

// The app speaks to the same door the website speaks to: the site origin, whose
// /api paths the edge forwards to the Django backend. Auth rides on the same
// HttpOnly cookie pair, the same device id and the same csrf echo as the site.
//
// The name matters as much as the path. Both halves of a member's account have to be
// read from one database, or a phone signs in to a copy of yesterday's person and a
// message sent from the website never reaches it. The site's own name is the one the
// box answers.
export const API_BASE = 'https://exposing.online';

const TIMEOUT_MS = 12000;

/** The seat's own token is read on the way in, and a hung tunnel must not hold the splash. */
const CSRF_WAIT_MS = 8000;

const CSRF_KEY = 'exposing.native.csrf';
const DEVICE_KEY = 'exposing.native.device';
const ACCESS_KEY = 'exposing.native.access';
const REFRESH_KEY = 'exposing.native.refresh';

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(status: number, data: unknown, message?: string) {
    super(message || `Request failed (${status}).`);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
  /** The one sentence a member should read, whichever shape the refusal took. */
  get detail(): string {
    const d = this.data;
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const row = d as Record<string, unknown>;
      if (typeof row.detail === 'string') return row.detail;
      for (const value of Object.values(row)) {
        if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
      }
    }
    return this.message;
  }
}

export interface Page<T> {
  results: T[];
  next_cursor: string | null;
  has_more: boolean;
}

export type Query = Record<string, string | number | boolean | undefined>;

/**
 * The seat for a request that stays open: an event stream is one long read rather than
 * a call, so it never gets the refresh a normal request replays itself behind. It is
 * handed the cookie the site's stream reads and this app's own bearer copy of the same
 * token, and the caller treats a refusal as silence rather than as a sign-out.
 */
export function streamHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'text/event-stream' };
  if (access) {
    headers.Authorization = `Bearer ${access}`;
    headers.Cookie = `exposing_access=${access}`;
  }
  return headers;
}

let device = '';
let csrf = '';
// The seat, held in the app's own storage. A phone's cookie jar is written by the
// network stack and read by nobody: it survives, it evaporates on an app update,
// and on some builds a Set-Cookie never lands in it at all. Every request below
// still sends whatever the jar holds, and asks the server for a copy it can keep.
let access = '';
let refreshTok = '';

function newDevice(): string {
  let out = '';
  for (let i = 0; i < 32; i += 1) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

/** Restores the stored identity, or mints one. Call once before the first request. */
export async function loadIdentity(): Promise<void> {
  const stored = await AsyncStorage.getItem(DEVICE_KEY);
  device = stored || newDevice();
  if (!stored) await AsyncStorage.setItem(DEVICE_KEY, device);
  csrf = (await AsyncStorage.getItem(CSRF_KEY)) || '';
  access = (await AsyncStorage.getItem(ACCESS_KEY)) || '';
  refreshTok = (await AsyncStorage.getItem(REFRESH_KEY)) || '';
  // A seat carried over from an earlier run is asked for its own token before anything
  // else is written. The phone keeps the copy an auth door once handed it, and the jar
  // underneath it rotates on its own schedule, so an app that starts a day later is
  // holding yesterday's answer and every write it makes is refused by its own seat.
  if (access) await syncCsrf();
}

/**
 * Read the token back out of the jar this app holds but cannot look into.
 *
 * The website lifts `exposing_csrf` out of `document.cookie` on every write, so a token
 * the server rotated behind its back is never stale there. A phone has no such read: an
 * app update, an account switch or a refresh whose answer was lost leaves it echoing a
 * token its own cookies no longer carry, and the member sees a like that does nothing, a
 * phone that never rings and a switch refused for a reason nobody can name.
 */
export async function syncCsrf(): Promise<boolean> {
  // Bounded on purpose: the boot and a sign-in both wait on this, and a tunnel that hangs
  // is a phone that shows a splash forever rather than one that simply writes with an old
  // token until the answer arrives.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CSRF_WAIT_MS);
  try {
    const res = await fetch(`${API_BASE}/api/auth/csrf/`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'X-Device-Id': device || newDevice() },
      credentials: 'include',
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const row = (await parseBody(res)) as Record<string, unknown> | null;
    const value = row && typeof row.csrf === 'string' ? row.csrf : '';
    if (!value) return false;
    rememberCsrf(value);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** The security middleware's own sentence, and the only one this replay is for. */
function csrfRefusal(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const detail = (data as Record<string, unknown>).detail;
  return typeof detail === 'string' && detail.startsWith('CSRF token missing');
}

function rememberCsrf(value: string): void {
  csrf = value;
  void AsyncStorage.setItem(CSRF_KEY, value);
}

/** Keeps whichever half of the seat an answer carried. */
function rememberTokens(row: Record<string, unknown>): void {
  const next = typeof row.access === 'string' ? row.access : '';
  const nextRefresh = typeof row.refresh === 'string' ? row.refresh : '';
  if (next) {
    access = next;
    void AsyncStorage.setItem(ACCESS_KEY, next);
  }
  if (nextRefresh) {
    refreshTok = nextRefresh;
    void AsyncStorage.setItem(REFRESH_KEY, nextRefresh);
  }
}

/** Forgets the seat. Called on sign-out and whenever the server says it is over. */
export async function forgetSession(): Promise<void> {
  access = '';
  refreshTok = '';
  csrf = '';
  await AsyncStorage.multiRemove([ACCESS_KEY, REFRESH_KEY, CSRF_KEY]);
}

/**
 * Keeps a seat this app did not earn at its own door. Google hands its credential to a
 * page Google already knows, so the browser finishes that sign-in and sends the pair
 * back over this app's own link. Written before anything else is asked, because the
 * read that names the member is itself a call that needs the seat.
 */
export async function adoptSession(seat: { access?: string; refresh?: string; csrf?: string }): Promise<void> {
  access = seat.access || '';
  refreshTok = seat.refresh || '';
  csrf = seat.csrf || '';
  await AsyncStorage.multiSet([
    [ACCESS_KEY, access],
    [REFRESH_KEY, refreshTok],
    [CSRF_KEY, csrf],
  ] as [string, string][]);
  // A handoff that came back without the token still came back with a jar holding one,
  // and the browser that finished the sign-in wrote it. Asked for, not guessed at.
  if (!csrf) await syncCsrf();
}

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  if (!parts.length) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${parts.join('&')}`;
}

function headersFor(unsafe: boolean, withBody: boolean, seat = access): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Device-Id': device || newDevice(),
    // Asks the auth doors to write the seat into the body as well as the jar.
    // A browser never sends it, so a token nobody can steal from a page is all
    // this ever buys.
    'X-Token-Session': '1',
  };
  if (seat) headers.Authorization = `Bearer ${seat}`;
  if (withBody) headers['Content-Type'] = 'application/json';
  if (unsafe && csrf) headers['X-CSRF-Token'] = csrf;
  return headers;
}

/** The site's rule: every /api/auth door skips the refresh dance except me/, which must refresh. */
function refreshable(path: string): boolean {
  if (!path.startsWith('/api/auth/')) return true;
  return path === '/api/auth/me/';
}

async function parseBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  query?: Query,
  replay = true,
  resynced = false,
): Promise<T> {
  const unsafe = method !== 'GET';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${withQuery(path, query)}`, {
      method,
      headers: headersFor(unsafe, body !== undefined),
      credentials: 'include',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(0, null, 'The server is not answering right now. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const data = await parseBody(res);
  if (res.status === 401 && replay && refreshable(path)) {
    const outcome = await refreshSession();
    if (outcome === 'ok') return request<T>(method, path, body, query, false, resynced);
    // Nobody answered, so nobody said this session is over: report the network
    // and leave the signed-in state alone rather than throwing the 401 onward.
    if (outcome === 'unreachable') {
      throw new ApiError(0, null, 'The server is not answering right now. Wait a few seconds and try again.');
    }
    // The server refused the seat itself, so the copy in storage is worth nothing.
    if (outcome === 'rejected') void forgetSession();
  }
  // A write refused for the token this app echoes is not a write the member did wrong.
  // The jar moved, so the copy is read back and the same ask is made once more; a second
  // refusal is a real one and is reported as it stands.
  if (res.status === 403 && unsafe && !resynced && csrfRefusal(data) && await syncCsrf()) {
    return request<T>(method, path, body, query, replay, true);
  }
  if (!res.ok) throw new ApiError(res.status, data);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const row = data as Record<string, unknown>;
    if (typeof row.csrf === 'string' && row.csrf) rememberCsrf(row.csrf);
    rememberTokens(row);
  }
  return data as T;
}

/** One refresh attempt at a time, shared: a burst of 401s queues behind a single call. */
let refreshing: Promise<'ok' | 'rejected' | 'unreachable'> | null = null;

function refreshSession(): Promise<'ok' | 'rejected' | 'unreachable'> {
  if (!refreshing) {
    refreshing = doRefresh().finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function doRefresh(): Promise<'ok' | 'rejected' | 'unreachable'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // The long token, not the short one: this door trades a seat for a newer seat,
    // and the access header every other call carries would be read as no seat at all.
    const res = await fetch(`${API_BASE}/api/auth/refresh/`, {
      method: 'POST',
      headers: headersFor(false, false, refreshTok),
      credentials: 'include',
      signal: controller.signal,
    });
    if (res.status === 429 || res.status >= 500) return 'unreachable';
    if (!res.ok) return 'rejected';
    const data = (await parseBody(res)) as Record<string, unknown> | null;
    if (data && typeof data.csrf === 'string') rememberCsrf(data.csrf);
    if (data) rememberTokens(data);
    return 'ok';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  deviceId: (): string => device || newDevice(),
  upload: (
    file: { uri: string; name: string; type: string },
    onProgress?: (pct: number) => void,
  ) =>
    new Promise<{ url: string; kind?: string; bytes?: number }>((resolve, reject) => {
      const form = new FormData();
      form.append('file', file as unknown as Blob);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/uploads/`);
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('X-Device-Id', api.deviceId());
      xhr.setRequestHeader('X-Token-Session', '1');
      if (access) xhr.setRequestHeader('Authorization', `Bearer ${access}`);
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onload = () => {
        let data: unknown = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* non-JSON refusal */ }
        if (xhr.status >= 200 && xhr.status < 300) {
          const row = data as Record<string, unknown> | null;
          if (row && typeof row.csrf === 'string') rememberCsrf(row.csrf);
          resolve(data as { url: string; kind?: string; bytes?: number });
        } else {
          reject(new ApiError(xhr.status, data));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, null, 'The upload failed. Try again.'));
      xhr.send(form);
    }),
};

/**
 * Media urls arrive relative to the site origin; an Image needs the whole address.
 * A bare storage key is the file's own name and is hung under `/media/`, the door
 * the site serves it from, because a player handed `uploads/x.mp4` reads the API's
 * root as the origin and asks for a file that is not there.
 *
 * `/media/` answers a file the bucket holds with a redirect to the bucket, and that
 * redirect is a whole trip to the server before a single byte of the picture moves:
 * a feed of cards pays it once per card, and a clip pays it before it can even read
 * its own length. So when the server names the bucket, the phone asks the bucket and
 * the trip is gone. Until it does, every file keeps walking through `/media/`.
 */
const MEDIA_CUT = '/media/';
let mediaBase = '';

export function setMediaBase(value: unknown): void {
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) mediaBase = value.replace(/\/+$/, '');
}

export function mediaUrl(url?: string | null): string | null {
  if (!url) return null;
  const cut = url.indexOf(MEDIA_CUT);
  if (cut >= 0) {
    // A row keeps the host that was answering when the file was written, and that host
    // can be retired under it — which is how every uploaded clip began failing to play on
    // a phone that had not yet been told where the bucket lives. Only the file's own name
    // is trusted, and it is hung under the address the app knows today.
    const tail = url.slice(cut + MEDIA_CUT.length).replace(/^\/+/, '');
    return `${mediaBase || `${API_BASE}/media`}/${tail}`;
  }
  if (/^(https?:|data:|file:|blob:)/i.test(url)) return url;
  const path = url.replace(/^\/+/, '');
  return `${API_BASE}/media/${path.startsWith('media/') ? path.slice(6) : path}`;
}
