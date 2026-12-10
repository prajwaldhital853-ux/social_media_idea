import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { GoogleSignin, isErrorWithCode, statusCodes } from '@react-native-google-signin/google-signin';
import { API_BASE, api } from './api';
import { readMeta } from './meta';

/**
 * Google's own sheet, inside the app.
 *
 * The credential comes back signed for the web client the server already verifies, so
 * nothing on the server changes: the app asks Google for an id token and posts it at
 * the same door the website's button posts at. A phone without Google's services, or a
 * build whose Android client is not registered, cannot run this, and says so rather
 * than leaving the button dead.
 */
export type GoogleAttempt =
  | { kind: 'token'; idToken: string }
  | { kind: 'cancelled' }
  | { kind: 'unavailable'; why: string };

export async function signInWithGoogle(): Promise<GoogleAttempt> {
  let clientId = '';
  const meta = await readMeta();
  const features = (meta?.features || {}) as Record<string, unknown>;
  if (features.googleLogin !== false && typeof meta?.googleClientId === 'string') {
    clientId = meta.googleClientId;
  }
  // Google refuses a sheet before it is drawn when the build's own signing certificate is
  // not one this phone's Google app knows, and the refusal arrives as a number. Without it
  // the reader only sees the app leave for a browser, which is the thing they asked about.
  if (!clientId) return { kind: 'unavailable', why: 'the server is not naming a Google client' };
  try {
    GoogleSignin.configure({ webClientId: clientId });
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const res = await GoogleSignin.signIn();
    const idToken = res.type === 'success' ? res.data?.idToken : null;
    return idToken ? { kind: 'token', idToken } : { kind: 'cancelled' };
  } catch (err) {
    if (isErrorWithCode(err) && err.code === statusCodes.SIGN_IN_CANCELLED) return { kind: 'cancelled' };
    if (isErrorWithCode(err)) return { kind: 'unavailable', why: `Google answered code ${err.code}` };
    return { kind: 'unavailable', why: 'this phone has no Google to ask' };
  }
}

/** Lets go of the Google account this phone picked, so the next tap shows the chooser again. */
export async function forgetGoogle(): Promise<void> {
  try {
    if (GoogleSignin.hasPreviousSignIn()) await GoogleSignin.signOut();
  } catch { /* nothing was held */ }
}

/**
 * The round trip for a phone that cannot run Google's own sheet.
 *
 * Google only hands its credential to a page Google has been told about, and the one
 * client id the server verifies against is the website's. So the member leaves the app
 * for one page on the site, signs in there, and the seat comes back on the app's own
 * link. The number minted before the jump is what makes that link mean something: it is
 * this app's answer to "which sign-in was this for", and a handoff that does not carry it
 * is thrown away rather than adopted.
 */
const HANDOFF_KEY = 'exposing.native.handoff';
const HANDOFF_PATH = 'auth/handoff';
const HANDOFF_LINK = 'exposing://auth/handoff';

/** Where one tap on the Google button can end up. */
export type GoogleRoundTrip =
  | { kind: 'handoff'; hand: GoogleHandoff }
  | { kind: 'browser' }
  | { kind: 'cancelled' }
  | { kind: 'failed' };

export interface GoogleHandoff {
  access?: string;
  refresh?: string;
  csrf?: string;
  username?: string;
  signup?: { email: string; name: string; ticket: string };
}

function nonce(): string {
  let out = '';
  for (let i = 0; i < 32; i += 1) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

/**
 * Leaves for the sign-in page and comes back with the seat.
 *
 * The page opens in the app's own tab rather than in the browser across the phone, so
 * Google's answer never becomes a trip to another app and, more importantly, the seat is
 * read from the tab's own return instead of from an intent the phone may or may not hand
 * over. A phone that cannot run that tab still gets the plain browser, where the same
 * link reaches the app through the operating system.
 */
export async function startGoogleSignIn(): Promise<GoogleRoundTrip> {
  const asked = nonce();
  await AsyncStorage.setItem(HANDOFF_KEY, asked);
  const target = `${API_BASE}/app-google?nonce=${asked}&device=${encodeURIComponent(api.deviceId())}`;
  try {
    const res = await WebBrowser.openAuthSessionAsync(target, HANDOFF_LINK);
    if (res.type !== 'success') {
      // The tab closed without answering. The relay parks the same seat with the
      // server, so a reader who finished there is claimed by the number this press
      // minted instead of being walked back to the login form empty-handed.
      const hand = await claimGoogleHandoff(asked);
      return hand ? { kind: 'handoff', hand } : { kind: 'cancelled' };
    }
    const hand = await readGoogleHandoff(res.url);
    if (hand) return { kind: 'handoff', hand };
    const claimed = await claimGoogleHandoff(asked);
    return claimed ? { kind: 'handoff', hand: claimed } : { kind: 'cancelled' };
  } catch {
    try {
      await Linking.openURL(target);
      return { kind: 'browser' };
    } catch {
      return { kind: 'failed' };
    }
  }
}

function queryOf(raw: string): Record<string, string> {
  const cut = raw.indexOf('?');
  const out: Record<string, string> = {};
  if (cut < 0) return out;
  for (const part of raw.slice(cut + 1).split('&')) {
    if (!part) continue;
    const at = part.indexOf('=');
    const key = at < 0 ? part : part.slice(0, at);
    const value = at < 0 ? '' : part.slice(at + 1);
    try {
      out[decodeURIComponent(key)] = decodeURIComponent(value.replace(/\+/g, ' '));
    } catch { /* a ragged escape is not the link we are waiting for */ }
  }
  return out;
}

/** The request number a handoff link carries, when it carries a well-formed one. */
export function handoffNonceOf(raw: string | null): string | null {
  if (!raw) return null;
  const asked = queryOf(raw).nonce || '';
  return /^[0-9a-f]{32}$/.test(asked) ? asked : null;
}

/**
 * Asks the server for the seat the relay page parked under a number.
 *
 * The gate stays shut while this phone still holds a different number: a link the app
 * never minted must not adopt, which is the same rule the nonce check reads. Holding
 * nothing, or holding the very number asked for, is a phone that lost its answer
 * mid-trip, and that phone is allowed to claim.
 */
export async function claimGoogleHandoff(asked: string): Promise<GoogleHandoff | null> {
  let held: string | null = null;
  try { held = await AsyncStorage.getItem(HANDOFF_KEY); } catch { held = null; }
  if (held && held !== asked) return null;
  try {
    const row = await api.post<Record<string, unknown>>('/api/auth/handoff/claim/', {
      nonce: asked, device_id: api.deviceId(),
    });
    const signup = row?.signup;
    if (signup && typeof signup === 'object') {
      const seat = signup as Record<string, unknown>;
      return { signup: { email: String(seat.email || ''), name: String(seat.name || ''), ticket: String(seat.ticket || '') } };
    }
    const access = typeof row?.access === 'string' ? row.access : '';
    const refresh = typeof row?.refresh === 'string' ? row.refresh : '';
    if (!access || !refresh) return null;
    return {
      access,
      refresh,
      csrf: typeof row?.csrf === 'string' ? row.csrf : '',
      username: typeof row?.username === 'string' ? row.username : '',
    };
  } catch {
    return null;
  }
}

/**
 * Reads the link the browser came back on, once. Whoever gets here first spends the
 * number, so a route mount and a url event cannot both take the same seat.
 */
export async function readGoogleHandoff(raw: string | null): Promise<GoogleHandoff | null> {
  if (!raw) return null;
  const link = Linking.parse(raw);
  // `exposing://auth/handoff` has no slash-ful path as far as a URL is concerned: `auth`
  // is the host and only `handoff` is the path. The route the app waits for is the two
  // joined, the same way expo-router itself reads the link. Reading one half of it is
  // what threw a finished sign-in away and sent the reader back to the login page.
  const fromLink = [link?.hostname, link?.path].filter(Boolean).join('/');
  const path = (fromLink || raw.replace(/^[a-z]+:\/\//i, '').split('?')[0] || '').replace(/^\/+/, '');
  if (path !== HANDOFF_PATH) return null;
  const q = queryOf(raw);
  if (!q.nonce) return null;
  const held = await AsyncStorage.getItem(HANDOFF_KEY);
  if (!held || held !== q.nonce) return null;
  await AsyncStorage.removeItem(HANDOFF_KEY);
  if (q.signup) {
    return { signup: { email: q.email || '', name: q.name || '', ticket: q.ticket || '' } };
  }
  if (!q.access && !q.refresh) return null;
  return { access: q.access, refresh: q.refresh, csrf: q.csrf, username: q.username };
}
