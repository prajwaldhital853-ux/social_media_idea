import AsyncStorage from '@react-native-async-storage/async-storage';

// The app speaks to the same door the website speaks to: the site origin, whose
// /api paths the edge forwards to the Django backend. Auth rides on the same
// HttpOnly cookie pair, the same device id and the same csrf echo as the site.
export const API_BASE = 'https://exposing.neptech.online';

const TIMEOUT_MS = 12000;

const CSRF_KEY = 'exposing.native.csrf';
const DEVICE_KEY = 'exposing.native.device';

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

let device = '';
let csrf = '';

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
}

function rememberCsrf(value: string): void {
  csrf = value;
  void AsyncStorage.setItem(CSRF_KEY, value);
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

function headersFor(unsafe: boolean, withBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Device-Id': device || newDevice(),
  };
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
  if (res.status === 401 && replay && refreshable(path)) {
    const outcome = await refreshSession();
    if (outcome === 'ok') return request<T>(method, path, body, query, false);
    // Nobody answered, so nobody said this session is over: report the network
    // and leave the signed-in state alone rather than throwing the 401 onward.
    if (outcome === 'unreachable') {
      throw new ApiError(0, null, 'The server is not answering right now. Wait a few seconds and try again.');
    }
  }
  const data = await parseBody(res);
  if (!res.ok) throw new ApiError(res.status, data);
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const row = data as Record<string, unknown>;
    if (typeof row.csrf === 'string') rememberCsrf(row.csrf);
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
    const res = await fetch(`${API_BASE}/api/auth/refresh/`, {
      method: 'POST',
      headers: headersFor(false, false),
      credentials: 'include',
      signal: controller.signal,
    });
    if (res.status === 429 || res.status >= 500) return 'unreachable';
    if (!res.ok) return 'rejected';
    const data = (await parseBody(res)) as Record<string, unknown> | null;
    if (data && typeof data.csrf === 'string') rememberCsrf(data.csrf);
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

/** Media urls arrive relative to the site origin; an Image needs the whole address. */
export function mediaUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url.startsWith('/') ? '' : '/'}${url}`;
}
