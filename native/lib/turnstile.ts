import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { API_BASE } from './api';
import { readMeta } from './meta';

/**
 * The bot check, answered inside the app.
 *
 * Turnstile measures a browser tab, and a native view has no tab to measure: there is no
 * referrer, no plugin list, no real navigation. So the site's own page is carried into the
 * app instead — a view nobody can see, holding the one page the widget already runs on,
 * with the answer sent back through the bridge. The member stays on the form they were on.
 *
 * That hidden page is a guess about what Cloudflare will accept, and a guess can be wrong:
 * a managed check sometimes decides it wants a finger on a box. When it does, the view is
 * brought forward inside the app and the member ticks it there. Only if the page itself
 * never answers does the member leave for a browser tab, which is the older door and stays
 * as the safety net rather than the usual route.
 *
 * The token is good for one verification and three hundred seconds, which is why it is
 * asked for at the moment of the press rather than held from when the screen opened. The
 * number that ties the answer to this attempt lives in this call and nowhere else: once
 * the press is over there is nothing left for a later message to be checked against.
 */
const HANDOFF_PATH = 'auth/handoff';
const HANDOFF_LINK = 'exposing://auth/handoff';

/** How long the check runs unseen before the app stops waiting on it and shows the box. */
export const QUIET_PATIENCE = 5000;

export type TurnstileTrip =
  | { kind: 'token'; token: string }
  | { kind: 'none' }
  | { kind: 'cancelled' }
  | { kind: 'failed' };

/**
 * The hidden page, run by the host that is mounted beside the navigator.
 *
 * `asked` is the number this file minted for the press and `tone` is the app's palette, so
 * a box that has to be shown arrives in the colours the member is already looking at. The
 * site key is not passed down: the page reads it from /api/meta/ the same way the site's
 * own forms do, and the view never holds the member's seat.
 *
 * `behind` keeps a check that wants a finger from showing itself while another sheet is
 * still up. `veiled` goes further: a check minted before any press exists never takes the
 * frame at all, whatever the page says, and only its answer is kept.
 */
export type QuietAsk = (
  asked: string, tone: string, behind?: boolean, veiled?: boolean,
) => Promise<TurnstileTrip>;

let quiet: QuietAsk | null = null;
let dropHeld: (() => void) | null = null;
let armHeld: (() => void) | null = null;

/** A hidden check that never answered is not asked twice in one run of the app. */
let quietRefused = false;

/**
 * Hang the hidden check on the library, for as long as the host is mounted.
 *
 * The host owns the view because a view is a thing on screen: it has to be rendered
 * somewhere, and the somewhere has to outlive the press that asked for it.
 *
 * `drop` ends a check whose press walked away, and `arm` lets a check that ran behind
 * another sheet show itself once nothing is in front of it any more.
 */
export function mountBotCheck(ask: QuietAsk, drop?: () => void, arm?: () => void): () => void {
  quiet = ask;
  dropHeld = drop ?? null;
  armHeld = arm ?? null;
  return () => {
    if (quiet !== ask) return;
    quiet = null;
    dropHeld = null;
    armHeld = null;
  };
}

/** Ends the check a press started, so nothing of ours lands after that press is over. */
export function dropQuiet(): void {
  dropHeld?.();
}

/** Lets a check that waited behind another sheet show itself now. */
export function armQuiet(): void {
  armHeld?.();
}

/** Report that the hidden page could not be used, so the next press goes straight to the tab. */
export function quietIsBroken(): void {
  quietRefused = true;
}

/**
 * A token minted before any press wants one.
 *
 * The hidden page takes a few seconds to answer, which is nothing while the reader is
 * still reading the form and everything after they come back from Google's sheet. The
 * login screen asks for one the moment it appears; the answer is held in `spare` and the
 * next press spends it at once, so the check is over before it began. A token lives three
 * hundred seconds and works once, so a stale spare is dropped rather than spent, a press
 * that arrives mid-mint waits for the mint instead of starting a second check the host
 * cannot run, and the mint itself is veiled: it never takes the frame.
 */
const SPARE_FRESH_MS = 280_000;
/**
 * A beat that re-mints while the form is open wants to fire *before* the spare goes
 * stale, not after, so it treats an answer older than this as spent. Kept under half
 * the freshness window so no tick of a two-minute beat lands on an answer that is
 * still spendable and gets wasted.
 */
const REFRESH_AFTER_MS = 160_000;
const WARM_PATIENCE = 15_000;
let spare: { token: string; minted: number } | null = null;
let warming: Promise<boolean> | null = null;

export function preRunTurnstile(tone: string = 'dark', refresh = false): Promise<boolean> {
  if (spare && Date.now() - spare.minted <= (refresh ? REFRESH_AFTER_MS : SPARE_FRESH_MS)) {
    return Promise.resolve(true);
  }
  if (warming) return warming;
  const run = (async () => {
    const quietAsk = quiet;
    if (!quietAsk || quietRefused) return false;
    const meta = await readMeta();
    if (typeof meta?.turnstileSiteKey !== 'string' || !meta.turnstileSiteKey) return false;
    const asked = nonce();
    const clock = setTimeout(() => dropQuiet(), WARM_PATIENCE);
    try {
      const out = await quietAsk(asked, tone, false, true);
      if (out.kind === 'token') {
        spare = { token: out.token, minted: Date.now() };
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      clearTimeout(clock);
    }
  })();
  warming = run;
  const settled = () => { if (warming === run) warming = null; };
  void run.then(settled, settled);
  return run;
}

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
 *
 * `quietOnly` asks the hidden page and nothing else: a press that only wants to save the
 * wait gets `{ kind: 'failed' }` back when the page did not answer, and asks again with
 * the tab allowed. `behind` keeps a check that wants a finger from showing itself while
 * another sheet is still up.
 */
export async function askTurnstile(
  tone: string = 'dark',
  quietOnly = false,
  behind = false,
): Promise<TurnstileTrip> {
  let siteKey = '';
  const meta = await readMeta();
  if (typeof meta?.turnstileSiteKey === 'string') siteKey = meta.turnstileSiteKey;
  if (!siteKey) return { kind: 'none' };
  // A spare minted while the form was being read is spent first: the check already ran,
  // so the press posts at once, and a fresh one is minted behind it for the press after.
  if (warming) await warming;
  if (spare && Date.now() - spare.minted <= SPARE_FRESH_MS) {
    const token = spare.token;
    spare = null;
    void preRunTurnstile(tone);
    return { kind: 'token', token };
  }
  spare = null;
  const asked = nonce();
  const held = quiet;
  if (held && !quietRefused) {
    const out = await held(asked, tone, behind);
    // Anything the hidden page actually finished with is the answer: a token, a server
    // that turned the check off, or a member who closed the box on purpose. Only a page
    // that never came back is a reason to try the older door.
    if (out.kind !== 'failed') return out;
    // A check that was only saving the wait says nothing about the hidden page itself.
    if (quietOnly) return out;
    quietIsBroken();
  }
  if (quietOnly) return { kind: 'failed' };
  return openTab(`${API_BASE}/app-turnstile?nonce=${asked}`, asked);
}

/**
 * The older door: one page on the site, in the browser the phone already trusts.
 *
 * Kept because a WebView is a harder place for Cloudflare to be satisfied in than a real
 * tab, and a member who cannot sign in has no use for an invisible check.
 */
async function openTab(target: string, asked: string): Promise<TurnstileTrip> {
  try {
    const res = await WebBrowser.openAuthSessionAsync(target, HANDOFF_LINK);
    if (res.type !== 'success') return { kind: 'cancelled' };
    const token = takeHandoff(res.url, asked);
    return token ? { kind: 'token', token } : { kind: 'cancelled' };
  } catch {
    return { kind: 'failed' };
  }
}

/**
 * Reads the answer off the link the check came back on.
 *
 * The number this app minted before it left has to be the one that returns, and a link
 * that does not carry it is thrown away rather than adopted: anything else sitting behind
 * that scheme can otherwise hand the app a token it never asked for. The page is asked to
 * speak through the bridge and this is the same door for a navigation, so both halves of
 * the handover are checked the same way.
 */
export function takeHandoff(raw: string | null | undefined, asked: string): string {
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

/**
 * The address the hidden view is loaded with.
 *
 * Built here so the view and this file cannot drift apart on the two halves of the
 * handover: the number the page is shown is the number the answer has to carry, and the
 * page never sees the member's seat, only this number.
 *
 * `bg` is the colour the app's own sheet is painted with. A WebView starts out white before
 * a page has said otherwise, so a box that has nothing to show is a white slab dropped into
 * the app; the page paints the colour it is handed and the card stays the colour it is.
 */
export function quietTarget(asked: string, tone: string, bg = ''): string {
  const q = new URLSearchParams({
    nonce: asked, quiet: '1', theme: tone === 'light' ? 'light' : 'dark',
  });
  if (/^#[0-9a-fA-F]{6}$/.test(bg)) q.set('bg', bg);
  return `${API_BASE}/app-turnstile?${q.toString()}`;
}
