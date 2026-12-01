import { api, API_ENABLED } from './api';

/**
 * Web Push: the browser's own wake-up call.
 *
 * The member's browser holds an address at its push service and a key pair of
 * its own; we hand the address to the server, the server seals a card for that
 * browser alone, and the service worker draws it whether the tab is in the
 * background, closed, or the site was never reopened. Nothing here is Exposing's
 * own protocol — this is the standard Push API, so it works in Chrome, Edge and
 * Firefox, and in Safari once the site is added to the Home Screen.
 *
 * The permission belongs to the browser and the server only holds the address,
 * so every function here reads the browser first and never assumes that what
 * the switch shows is what the operating system will allow.
 */

const SW_PATH = '/sw.js';
const SUBSCRIBE = '/api/notifications/push/subscribe/';
const UNSUBSCRIBE = '/api/notifications/push/unsubscribe/';
const CONFIG = '/api/notifications/push/config/';
// The ask is remembered for the browsing session, not forever: a desktop Chrome
// that dismissed the bubble once still gets asked the next time the browser is
// started, which is what a site that wants alerts awake means. Chrome itself
// stops showing a bubble to a site that knocks too often, so this cannot nag.
const ASKED = 'exposing.push.asked';
// A switch the member turned off by hand is remembered for the session, so the
// arrival ask does not quietly undo it — and so the next start of the browser is
// default-on again, which is what the site wants. The permanent answer is the
// operating system's: block the site there and the switch reads blocked.
const MUTED = 'exposing.push.muted';

export type PushState = 'on' | 'off' | 'blocked' | 'unsupported';

/** The flags live in storage a private window can refuse to give. */
function read(store: Storage, key: string): boolean {
  try {
    return store.getItem(key) === '1';
  } catch {
    return false;
  }
}

function remember(store: Storage, key: string): void {
  try {
    store.setItem(key, '1');
  } catch { /* nothing kept, so the next load simply asks again */ }
}

function forget(store: Storage, key: string): void {
  try {
    store.removeItem(key);
  } catch { /* nothing kept in the first place */ }
}

/** What this browser is physically able to do, before anybody is asked. */
export function pushSupported(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window;
}

function applePhone(): boolean {
  if (typeof window === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * Whether this is an iPhone or iPad running Exposing as its own installed app.
 *
 * iOS hands out `PushManager` only to a Home Screen web app, so its presence is
 * the test for both halves of the question: Apple's rules apply, and the site is
 * in the one shape where Apple lets them be used.
 */
export function iosWebApp(): boolean {
  return applePhone() && 'PushManager' in window;
}

/** An iPhone in a Safari tab, where Apple withholds the push API entirely. */
export function iosTab(): boolean {
  return applePhone() && typeof window !== 'undefined' && !('PushManager' in window);
}

let regCache: Promise<ServiceWorkerRegistration> | null = null;
let keyCache = '';

/**
 * The registration is remembered, not re-requested.
 *
 * iOS decides whether a tap is behind `pushManager.subscribe()` by looking at
 * what was awaited before it. A handler that waits on a registration, a config
 * read and a permission dialog has nothing left to spend by the time it
 * subscribes, and Apple refuses the call without a word. Caching lets the second
 * tap reach `subscribe()` through promises that already settled.
 */
function worker(): Promise<ServiceWorkerRegistration> {
  if (!regCache) {
    regCache = navigator.serviceWorker.register(SW_PATH).catch(err => {
      regCache = null;
      throw err;
    });
  }
  return regCache;
}

/**
 * Brave on a computer deserves its own sentence.
 *
 * The desktop build keeps Google's push channel switched off unless the member
 * turns it on, and it does that silently: the permission is granted, the
 * address is filed, the switch lights up, and every card the server sends is
 * dropped at the door. The phone builds ride the system's own channel and work
 * as shipped, so only the desktop build gets told.
 */
export async function bravePushHint(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const brave = (navigator as Navigator & { brave?: { isBrave?: () => Promise<boolean> } }).brave;
    if (!brave?.isBrave || !(await brave.isBrave())) return false;
    return !/Android|iPhone|iPad/i.test(navigator.userAgent);
  } catch {
    return false;
  }
}

/** VAPID public keys travel as base64url, which is not what `atob` speaks. */
function asKey(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  // Over an explicit ArrayBuffer: `pushManager` refuses a source that could be
  // a shared buffer, and a bare `Uint8Array` is typed as if it might be one.
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function keysOf(sub: PushSubscription) {
  const keys = sub.toJSON().keys || {};
  return { p256dh: keys.p256dh || '', auth: keys.auth || '' };
}

/**
 * Which key the browser's address was filed under.
 *
 * The subscription carries the server's public key as DER, whose last 65 bytes
 * are the raw point we handed it — base64url'd the same way `pushkeys` prints.
 */
function filedKey(sub: PushSubscription): string {
  const der = sub.options.applicationServerKey;
  if (!der) return '';
  let bin = '';
  const raw = new Uint8Array(der).slice(-65);
  for (let i = 0; i < raw.length; i += 1) bin += String.fromCharCode(raw[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Whether the switch should read as on.
 *
 * Read from the browser rather than the server: a member who revokes the right
 * in the address bar has turned push off whatever our database says, and a
 * switch that stays lit after that is a switch that lies.
 */
/**
 * Whether the switch should read as on.
 *
 * Read from the browser rather than the server — but also confirmed by it: one
 * browser files one address for every account living in it, so an address the
 * browser can see may belong to whoever signed in last. A switch lit over an
 * address that points at somebody else is a switch that lies twice.
 */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  try {
    const held = await (await worker()).pushManager.getSubscription();
    if (!held) return 'off';
    const config = await api.get<{ filed: boolean }>(CONFIG, { endpoint: held.endpoint });
    return config.filed ? 'on' : 'off';
  } catch (err) {
    console.warn('[push] could not read the switch:', err);
    return 'off';
  }
}

/**
 * Chrome answers a permission call from a page nobody is looking at with a
 * refusal the member never saw, so the arrival ask waits for the tab to come
 * forward rather than burning the shot the origin gets.
 */
function untilVisible(): Promise<void> {
  if (document.visibilityState === 'visible') return Promise.resolve();
  return new Promise(resolve => {
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', wake);
      resolve();
    };
    document.addEventListener('visibilitychange', wake);
  });
}

/**
 * The server's half of the VAPID pair, remembered so a tap does not have to wait
 * for the network before it is allowed to subscribe.
 */
async function fetchedKey(): Promise<string> {
  const config = await api.get<{ enabled: boolean; public_key: string }>(CONFIG);
  keyCache = config?.enabled ? (config.public_key || '') : '';
  return keyCache;
}

function warmKey(): Promise<string> {
  return fetchedKey().catch(() => '');
}

/**
 * Ask, subscribe, hand the address over.
 *
 * Nothing here throws: a browser that will not register its worker, or a server
 * that is briefly unreachable, has to come back as an answer the switch can
 * show. A click whose promise rejects leaves the switch frozen mid-click, which
 * reads to the member as a control that does nothing.
 *
 * On an iPhone this is a two-tap door by design. Apple gives the first tap to the
 * permission dialog and then looks for a tap of its own behind `subscribe()`, so
 * the same click cannot do both, and the answer says so instead of failing quiet.
 */
export async function enablePush(): Promise<{ ok: boolean; detail?: string; again?: boolean }> {
  if (!pushSupported()) {
    return { ok: false, detail: 'This site has to be added to the Home Screen before it can send notifications.' };
  }
  if (!API_ENABLED) return { ok: false, detail: 'Push needs the server.' };
  const onIos = iosWebApp();
  if (Notification.permission === 'denied') {
    return {
      ok: false,
      detail: onIos
        ? 'iPhone has notifications turned off for Exposing. Allow them in the Settings app, then switch this back on.'
        : 'Notifications are blocked for this site. Allow them in the address bar.',
    };
  }
  try {
    if (Notification.permission === 'default') {
      // Nothing that needs a tap goes first: registering the worker and reading
      // the key are warm before the dialog has eaten the click.
      void worker();
      void warmKey();
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return { ok: false, detail: 'Notifications were not allowed.' };
      if (onIos) return { ok: false, again: true, detail: 'Allowed. Tap the switch once more to finish.' };
    }
    const publicKey = keyCache || await fetchedKey();
    if (!publicKey) return { ok: false, detail: 'Push is not switched on at Exposing yet.' };
    const reg = await worker();
    if (onIos) {
      // Subscribed straight through, with no read of the old address first: that
      // read is a wait, and a wait is what iOS counts against the tap.
      const sub = await iosSubscribe(reg, publicKey);
      await api.post(SUBSCRIBE, { endpoint: sub.endpoint, keys: keysOf(sub) });
      forget(window.sessionStorage, MUTED);
      return { ok: true };
    }
    const held = await reg.pushManager.getSubscription();
    // An address filed under a key we no longer hold is a dead one — the push
    // service shrugs at every card sealed for the new half. Throw it and re-take.
    const keeps = held !== null && filedKey(held) === publicKey;
    if (held && !keeps) await held.unsubscribe();
    const sub = keeps
      ? held!
      : await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: asKey(publicKey),
      });
    await api.post(SUBSCRIBE, { endpoint: sub.endpoint, keys: keysOf(sub) });
    forget(window.sessionStorage, MUTED);
    return { ok: true };
  } catch (err) {
    // Silent failures are the reason "the switch is on but nothing arrives"
    // could never be diagnosed: a swallowed subscribe leaves no trace anywhere.
    console.warn('[push] could not file this browser:', err);
    const refused = err instanceof DOMException && err.name === 'NotAllowedError';
    if (refused && onIos) {
      return {
        ok: false,
        again: true,
        detail: 'iPhone wanted another tap. Press the switch again.',
      };
    }
    return {
      ok: false,
      detail: refused
        ? 'The browser or Windows refused it. Check the site permission in the address bar and the notification switch Windows holds for this browser.'
        : 'This browser would not take the address. Try again.',
    };
  }
}

/** Subscribe without looking first, and make one attempt to untangle an old key. */
async function iosSubscribe(reg: ServiceWorkerRegistration, publicKey: string): Promise<PushSubscription> {
  const options = { userVisibleOnly: true, applicationServerKey: asKey(publicKey) };
  try {
    return await reg.pushManager.subscribe(options);
  } catch (err) {
    const stale = await reg.pushManager.getSubscription();
    if (!stale) throw err;
    await stale.unsubscribe();
    return reg.pushManager.subscribe(options);
  }
}

/**
 * Turn alerts on as soon as the site is open.
 *
 * The member's ask is that Exposing want the right up front instead of leaving
 * it to be found in Settings. What keeps that from turning into nagging: a
 * browser that already holds the right is re-filed rather than re-asked, a
 * hidden tab is left alone until it comes forward, and a tab that has been
 * asked in this session is not asked a second time.
 */
export async function autoPush(): Promise<PushState> {
  if (!pushSupported() || !API_ENABLED) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'granted') {
    // The right is already held — including by a member who allowed it from the
    // address bar without ever finding the switch, which is the case the old
    // switch used to get wrong. Take the address under the key held now and
    // point it at whoever is signed in, which is also what repairs an address
    // left behind by a key that has since changed.
    if (read(window.sessionStorage, MUTED)) return 'off';
    return (await enablePush()).ok ? 'on' : 'off';
  }
  // iOS shows no dialog to a page nobody tapped, so the arrival ask is not spent
  // here — it would be answered by silence and remembered as a question already
  // asked. What an iPhone does get is the worker installed and the key read, so
  // the tap on the Settings switch finds everything settled and can subscribe.
  if (iosWebApp()) {
    void worker();
    void warmKey();
    return 'off';
  }
  // Nothing answered yet, so ask. Once per session is enough for one visit;
  // Chrome stops drawing the bubble for a site that is told no repeatedly, so
  // the next browser start is the honest place to try again.
  if (read(window.sessionStorage, ASKED)) return 'off';
  await untilVisible();
  remember(window.sessionStorage, ASKED);
  return (await enablePush()).ok ? 'on' : 'off';
}

/** Remember that this tab turned alerts off by hand, so arrival leaves it be. */
export function mutePush(): void {
  remember(window.sessionStorage, MUTED);
}

/** Silence this browser, here and at the server, in whichever order they work. */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  try {
    const sub = await (await worker()).pushManager.getSubscription();
    if (!sub) return;
    try {
      await api.post(UNSUBSCRIBE, { endpoint: sub.endpoint });
    } catch { /* the address is dropped below regardless; the server prunes it later */ }
    await sub.unsubscribe();
  } catch { /* nothing to undo */ }
}
