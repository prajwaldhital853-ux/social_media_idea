import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { API_BASE, api } from './api';

/**
 * The round trip this app cannot avoid.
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

/** Leaves for the browser. Throws when the phone has nothing that can open a page. */
export async function startGoogleSignIn(): Promise<void> {
  const asked = nonce();
  await AsyncStorage.setItem(HANDOFF_KEY, asked);
  const target = `${API_BASE}/app-google?nonce=${asked}&device=${encodeURIComponent(api.deviceId())}`;
  await Linking.openURL(target);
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

/**
 * Reads the link the browser came back on, once. Whoever gets here first spends the
 * number, so a route mount and a url event cannot both take the same seat.
 */
export async function readGoogleHandoff(raw: string | null): Promise<GoogleHandoff | null> {
  if (!raw) return null;
  const link = Linking.parse(raw);
  const path = (link?.path || raw.replace(/^[a-z]+:\/\//i, '').split('?')[0] || '').replace(/^\/+/, '');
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
