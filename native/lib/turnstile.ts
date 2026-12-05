import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { API_BASE, api } from './api';

/**
 * The bot check, answered outside the app.
 *
 * Turnstile measures a browser tab, and a native view has no tab to measure: there is no
 * referrer, no plugin list, no real navigation. So the member leaves for one page on the
 * site, the widget runs where it already runs, and the answer comes back through the
 * app's own tab. `expo-web-browser` is already compiled into this build for the Google
 * round trip, so this costs no new native dependency and no fresh APK.
 *
 * The token is good for one verification and three hundred seconds, which is why it is
 * asked for at the moment of the press rather than held from when the screen opened. The
 * number that ties the answer to this attempt lives in this call and nowhere else: once
 * the press is over there is nothing left for a later link to be checked against.
 */
const HANDOFF_PATH = 'auth/handoff';
const HANDOFF_LINK = 'exposing://auth/handoff';

export type TurnstileTrip =
  | { kind: 'token'; token: string }
  | { kind: 'none' }
  | { kind: 'cancelled' }
  | { kind: 'failed' };

function nonce(): string {
  let out = '';
  for (let i = 0; i < 32; i += 1) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

function param(raw: string, key: string): string {
  const cut = raw.indexOf('?');
  if (cut < 0) return '';
  for (const part of raw.slice(cut + 1).split('&')) {
    const at = part.indexOf('=');
    if (at < 0 || part.slice(0, at) !== key) continue;
    try {
      return decodeURIComponent(part.slice(at + 1).replace(/\+/g, ' '));
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Leaves for the check and comes back with the answer.
 *
 * A server with no site key published has nothing to ask, and the door is posted at with
 * no answer rather than sending the member out for a box that does not exist.
 */
export async function askTurnstile(): Promise<TurnstileTrip> {
  let siteKey = '';
  try {
    const meta = await api.get<{ turnstileSiteKey?: string }>('/api/meta/');
    if (typeof meta?.turnstileSiteKey === 'string') siteKey = meta.turnstileSiteKey;
  } catch {
    return { kind: 'none' };
  }
  if (!siteKey) return { kind: 'none' };
  const asked = nonce();
  const target = `${API_BASE}/app-turnstile?nonce=${asked}`;
  try {
    const res = await WebBrowser.openAuthSessionAsync(target, HANDOFF_LINK);
    if (res.type !== 'success') return { kind: 'cancelled' };
    const token = takeTurnstile(res.url, asked);
    return token ? { kind: 'token', token } : { kind: 'cancelled' };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Reads the answer off the link the tab came back on.
 *
 * The number this app minted before it left has to be the one that returns, and a link
 * that does not carry it is thrown away rather than adopted: anything else sitting behind
 * that scheme can otherwise hand the app a token it never asked for.
 */
function takeTurnstile(raw: string | null | undefined, asked: string): string {
  if (!raw) return '';
  const link = Linking.parse(raw);
  // `exposing://auth/handoff` reads as a host and a path, not a path: `auth` is the
  // hostname as far as a URL is concerned. Both halves joined is what the Google round
  // trip compares against, and what expo-router itself resolves the link to.
  const fromLink = [link?.hostname, link?.path].filter(Boolean).join('/');
  const path = (fromLink || raw.replace(/^[a-z]+:\/\//i, '').split('?')[0] || '').replace(/^\/+/, '');
  if (path !== HANDOFF_PATH) return '';
  if (param(raw, 'nonce') !== asked) return '';
  return param(raw, 'cf_token');
}

/** What an auth door sends: the answer, or nothing to send. */
export async function turnstileToken(): Promise<string> {
  const trip = await askTurnstile();
  return trip.kind === 'token' ? trip.token : '';
}
