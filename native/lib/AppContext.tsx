import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, api, adoptSession, forgetSession, loadIdentity } from './api';
import { featuresOf, readMeta as readSharedMeta } from './meta';
import { I18N, TranslationKey } from './i18n';
import { forgetGoogle, signInWithGoogle, startGoogleSignIn, type GoogleHandoff, type GoogleRoundTrip } from './google';
import { clearNotes, readSoundPreference, startNotesWatch } from './notifications';
import { forgetPush, registerPush } from './push';
import { quietAll } from './mediaVoice';
import { armQuiet, askTurnstile, dropQuiet } from './turnstile';
import { dark, light, type Mode, type Theme } from './theme';

const LANG_KEY = 'exposing.native.lang';
const MODE_KEY = 'exposing.native.theme';

export interface Me {
  id: number;
  username: string;
  email?: string;
  name?: string;
  avatar?: string;
  [key: string]: unknown;
}

export interface AuthUser {
  name?: string;
  username?: string;
  [key: string]: unknown;
}

/** One answer from an auth door, shaped the way the site's own login reads them. */
export interface AuthResult {
  ok: boolean;
  user?: AuthUser;
  challenge?: string;
  expiresIn?: number;
  /** Seconds the server holds this address before it will carry another code. */
  resendIn?: number;
  emailHint?: string;
  emailNotVerified?: boolean;
  needsSignup?: boolean;
  prefill?: { email: string; name: string; google_sub: string; ticket: string };
  googleOnly?: boolean;
  suspended?: boolean;
  locked?: boolean;
  banScope?: string;
  retryIn?: number | null;
  attemptsLeft?: number;
  detail?: string;
}

export interface SignupPayload {
  username: string;
  email: string;
  password: string;
  name: string;
  dob: string;
  country: string;
  province?: string;
  city?: string;
  ticket?: string;
}

/** What a tap on Google's button came back with. */
export type GoogleTry =
  | { kind: 'result'; res: AuthResult }
  | { kind: 'cancelled' }
  | { kind: 'unavailable'; why: string };

/** The bot check's answer. `retry` means the unseen page never came back, ask again. */
interface BotAsk {
  token: string;
  error?: string;
  retry?: boolean;
}

export interface OtpResend {
  challenge?: string;
  expiresIn?: number;
  resendIn?: number;
  retryIn?: number;
  error?: string;
}

export interface ResetAsk {
  challenge?: string;
  expiresIn?: number;
  resendIn?: number;
  detail?: string;
  error?: string;
}

export interface ResetVerify {
  ok: boolean;
  ticket?: string;
  detail?: string;
  error?: string;
  attemptsLeft?: number;
}

export interface ResetConfirm {
  ok: boolean;
  detail?: string;
  error?: string;
}

const rowOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/**
 * The challenge is the server's own row id. It comes back as a number, and a
 * screen that only reads a string throws the whole code step away: the letter
 * arrives, the box never does. Same widening the site's dto.idOf does.
 */
const idOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

const challengeOf = (row: Record<string, unknown>): string => idOf(row.challenge);

/**
 * The doors the Admin can shut, and what the reader is told when one is shut. The
 * same five switches the console's features desk writes, read from the same
 * `GET /api/meta/` row the member site reads.
 */
const OFF_KEYS = {
  marketplace: 'off_marketplace',
  video: 'off_video',
  wallet: 'off_wallet',
  messages: 'off_messages',
  promotion: 'off_promotion',
} as const;

export type FeatureName = keyof typeof OFF_KEYS;

function authFromData(row: Record<string, unknown>, status: number): AuthResult {
  const out: AuthResult = { ok: status < 400, detail: typeof row.detail === 'string' ? row.detail : undefined };
  const challenge = challengeOf(row);
  if (challenge) out.challenge = challenge;
  const expiresIn = num(row.expires_in);
  if (expiresIn !== undefined) out.expiresIn = expiresIn;
  const resendIn = num(row.resend_in);
  if (resendIn !== undefined) out.resendIn = resendIn;
  if (typeof row.email_hint === 'string') out.emailHint = row.email_hint;
  if (row.email_not_verified === true) out.emailNotVerified = true;
  if (row.needs_signup === true) out.needsSignup = true;
  if (row.prefill && typeof row.prefill === 'object') out.prefill = row.prefill as AuthResult['prefill'];
  if (row.google_only === true) out.googleOnly = true;
  if (row.suspended === true) out.suspended = true;
  if (row.locked === true) out.locked = true;
  if (typeof row.scope === 'string') out.banScope = row.scope;
  if (typeof row.retry_in === 'number') out.retryIn = row.retry_in;
  const attempts = num(row.attempts_left);
  if (attempts !== undefined) out.attemptsLeft = attempts;
  if (row.user && typeof row.user === 'object') out.user = row.user as AuthUser;
  return out;
}

interface AppCtx {
  booted: boolean;
  me: Me | null;
  lang: 'en' | 'ne';
  mode: Mode;
  theme: Theme;
  setLang(lang: 'en' | 'ne'): void;
  setMode(mode: Mode): void;
  t(key: TranslationKey, vars?: Record<string, unknown>): string;
  /**
   * The doors the Admin closes, in the words the site uses. A closed door keeps its
   * place on the screen and answers a touch with the sentence rather than a write the
   * server has already refused, which is the site's own `aria-disabled` + toast pair.
   */
  featureLock(key: FeatureName): { msg: string } | null;
  /**
   * The doors a suspended row closes, in the words the site uses. A row the console
   * took down stays readable for its author as a reminder and the server refuses
   * every change through it, so the card names the refusal instead of sending a
   * request that only comes back as an error.
   */
  suspensionLock(kind: 'post' | 'listing' | 'comment', status?: string): { msg: string } | null;
  signIn(email: string, password: string): Promise<AuthResult>;
  confirmOtp(challenge: string, code: string): Promise<AuthResult>;
  resendOtp(challenge: string): Promise<OtpResend>;
  signUp(payload: SignupPayload): Promise<AuthResult>;
  requestReset(email: string): Promise<ResetAsk>;
  verifyReset(challenge: string, code: string): Promise<ResetVerify>;
  confirmReset(challenge: string, password: string, ticket: string, email: string): Promise<ResetConfirm>;
  signOut(): Promise<void>;
  /** Whose seat is held right now. A switched account re-reads it instead of guessing. */
  readSession(): Promise<AuthUser | null>;
  /**
   * Fold a write into the seat's own row. The site does the same thing after a saved
   * profile patch: the switch the reader just moved stays where they left it, and the
   * server's answer settles the rest of the row, instead of the screen waiting on a
   * re-read to learn what it just changed.
   */
  mergeMe(patch: Record<string, unknown>): void;
  /**
   * Leaves for the browser to finish a Google sign-in, then takes the seat it carries
   * back. Returns 'seat' when a member is sitting in the app, 'signup' when Google knew
   * the address but this server did not, and 'none' when nothing arrived.
   */
  googleSignIn(): Promise<GoogleRoundTrip>;
  /** Google's own sheet inside the app, spent at the server's Google door. */
  googleToken(): Promise<GoogleTry>;
  adoptGoogle(hand: GoogleHandoff | null): Promise<'seat' | 'signup' | 'none'>;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp outside the provider');
  return ctx;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [booted, setBooted] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [lang, setLangState] = useState<'en' | 'ne'>('en');
  const [mode, setModeState] = useState<Mode>('light');
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [metaKnown, setMetaKnown] = useState(false);
  const theme = mode === 'dark' ? dark : light;

  /**
   * The server's own card: where the pictures live and which doors are open.
   *
   * A phone learns both from one read, and a read that never happened — the first run after
   * an install, a tunnel that was not up yet — leaves the app walking every clip through the
   * API door instead of the bucket and every switch on the answer it did not get. So the
   * question is asked once at the boot and again whenever the phone hands the app back, until
   * it is answered.
   */
  const readMeta = useCallback(async () => {
    // The shared card: the composer, the shelf, the message switch and the bot check all
    // read the same door, and one trip is the whole point of asking it this way.
    const row = await readSharedMeta();
    if (!row) return false;
    setFeatures(featuresOf(row));
    return true;
  }, []);

  useEffect(() => {
    if (metaKnown) return undefined;
    const sub = AppState.addEventListener('change', next => {
      if (next !== 'active') return;
      void readMeta().then(setMetaKnown);
    });
    return () => sub.remove();
  }, [metaKnown, readMeta]);

  useEffect(() => {
    (async () => {
      await loadIdentity();
      try {
        const stored = await AsyncStorage.getItem(LANG_KEY);
        if (stored === 'ne' || stored === 'en') setLangState(stored);
        // The site picks dark for a desk and light for a phone. This is always a
        // phone, so light is the starting answer and only an explicit choice
        // from the toggle in the bar moves it.
        const saved = await AsyncStorage.getItem(MODE_KEY);
        if (saved === 'dark' || saved === 'light') setModeState(saved);
      } catch { /* nothing kept yet */ }
      // Both reads go out together: the opening waits on them, and asking one after the
      // other made a cold start pay for two round trips before the first frame.
      await Promise.all([
        readMeta().then(setMetaKnown),
        api.get<Me>('/api/auth/me/')
          .then(row => { if (row && typeof row.id === 'number') setMe(row); })
          .catch(() => { /* signed out, or the network is away */ }),
      ]);
      setBooted(true);
    })();
  }, [readMeta]);

  // The chime switch is the site's own preference, read back before the first bell.
  useEffect(() => { void readSoundPreference(); }, []);

  // The bell is one number for the whole app, so one wire keeps it: whatever bar the
  // reader is looking at, it is counting the same waiting rows. The same arrival is
  // what files this phone under the seat that just appeared, so that signing in on a
  // second account moves the card rather than leaving it on the first one's desk.
  useEffect(() => {
    if (!me?.username) {
      clearNotes();
      return undefined;
    }
    void registerPush();
    return startNotesWatch(me.username);
  }, [me?.username]);

  const setLang = useCallback((next: 'en' | 'ne') => {
    setLangState(next);
    void AsyncStorage.setItem(LANG_KEY, next);
  }, []);

  const setMode = useCallback((next: Mode) => {
    setModeState(next);
    void AsyncStorage.setItem(MODE_KEY, next);
  }, []);

  const t = useCallback((key: TranslationKey, vars?: Record<string, unknown>) => {
    let s = ((I18N[lang] as Record<string, string>)[key] || (I18N.en as Record<string, string>)[key] || key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
    }
    return s;
  }, [lang]);

  /**
   * The bot check, asked the way the site asks it: no answer, no request.
   *
   * A server with no check published has nothing to ask, so `none` carries on with an
   * empty token. Anything else the trip can end as is a check the member did not answer,
   * and posting the password anyway would be the app dodging its own door — which is what
   * made the site's check look like it was missing here.
   *
   * `mode` goes with the ask because the check may have to show itself: a box drawn in the
   * palette the member is already looking at reads as part of the app, and a black slab on
   * a light page reads as something that got dropped in.
   */
  const botAnswer = useCallback(async (quietOnly = false, behind = false): Promise<BotAsk> => {
    const trip = await askTurnstile(mode, quietOnly, behind);
    if (trip.kind === 'none') return { token: '' };
    if (trip.kind === 'token') return { token: trip.token };
    // A check that was only saving the wait did not answer, and the press asks again with
    // the browser tab allowed rather than telling the member the check failed.
    if (quietOnly && trip.kind === 'failed') return { token: '', retry: true };
    return { token: '', error: t(trip.kind === 'cancelled' ? 'needBotCheck' : 'botFailed') };
  }, [mode, t]);

  const readSession = useCallback(async (): Promise<AuthUser | null> => {
    const row = await api.get<Me>('/api/auth/me/');
    if (row && typeof row.id === 'number') {
      setMe(row);
      return { name: row.name, username: row.username };
    }
    return null;
  }, []);

  /**
   * A door that names the person who got in has already opened. The profile read
   * afterwards only buys a nicer display name, so a seat the phone failed to keep
   * cannot turn a right password into a sentence about missing credentials.
   */
  const withSeat = useCallback(async (row: Record<string, unknown>, status: number): Promise<AuthResult> => {
    const res = authFromData(row, status);
    if (!res.user) return res;
    const named = res.user;
    try {
      const me = await readSession();
      return { ...res, user: me || named };
    } catch {
      return { ...res, user: named };
    }
  }, [readSession]);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthResult> => {
    // The check is answered in the app's own tab before the password is posted, because
    // the door asks it first: a press with no answer there is refused before the phone
    // ever learns whether the address holds a member.
    const ask = await botAnswer();
    if (ask.error) return { ok: false, detail: ask.error };
    const cfToken = ask.token;
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/login/', {
        email, password, device_id: api.deviceId(), cf_token: cfToken,
      }));
      if (challengeOf(row)) return authFromData(row, 200);
      return await withSeat(row, 200);
    } catch (err) {
      if (err instanceof ApiError) return authFromData(rowOf(err.data), err.status);
      throw err;
    }
  }, [botAnswer, withSeat]);

  /**
   * Google's own sheet, opened inside the app. The credential is spent at the same door
   * the website's button spends it at, so the answer is an ordinary auth answer: a seat,
   * a code step for a new device, or a signup the server has not seen before.
   */
  const googleToken = useCallback(async (): Promise<GoogleTry> => {
    // The check runs while Google's own sheet is still up, so by the time the credential
    // comes back the answer is usually already in hand instead of the press sitting on a
    // box for seconds. It stays behind the sheet and is dropped if the press walks away.
    const early: Promise<BotAsk | null> = botAnswer(true, true).catch(() => null);
    let attempt: Awaited<ReturnType<typeof signInWithGoogle>>;
    try {
      attempt = await signInWithGoogle();
    } catch {
      dropQuiet();
      return { kind: 'unavailable', why: 'the server did not answer' };
    }
    if (attempt.kind === 'cancelled') {
      dropQuiet();
      return { kind: 'cancelled' };
    }
    if (attempt.kind === 'unavailable') {
      dropQuiet();
      return { kind: 'unavailable', why: attempt.why };
    }
    armQuiet();
    let ask = await early;
    if (!ask || ask.retry) ask = await botAnswer();
    if (ask.error) return { kind: 'result', res: { ok: false, detail: ask.error } };
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/google/', {
        id_token: attempt.idToken, cf_token: ask.token, device_id: api.deviceId(),
      }));
      if (challengeOf(row)) {
        // The pick this phone made is let go the moment a code is asked for instead of a
        // seat: a reader who backs out to try another account then gets the chooser,
        // not a silent walk back into the same account and the same code.
        void forgetGoogle();
        return { kind: 'result', res: authFromData(row, 200) };
      }
      return { kind: 'result', res: await withSeat(row, 200) };
    } catch (err) {
      if (err instanceof ApiError) return { kind: 'result', res: authFromData(rowOf(err.data), err.status) };
      return { kind: 'unavailable', why: 'the server did not answer' };
    }
  }, [botAnswer, withSeat]);

  /**
   * Google's credential is only ever handed to a page Google recognises, and a phone
   * without Google's own sheet has none, so the member finishes on a page in the app's own
   * tab and the seat comes back through it. When the tab could not run at all the link
   * goes to the browser instead, and the handoff route is still the thing that catches it.
   */
  const googleSignIn = useCallback(async (): Promise<GoogleRoundTrip> => {
    try {
      return await startGoogleSignIn();
    } catch {
      return { kind: 'failed' };
    }
  }, []);

  /**
   * Keeps the seat the browser carried home before anything is asked of the server,
   * because the read that names the member is itself a call that needs it. A member the
   * app could not name this launch is still a member: the seat is kept, and the next boot
   * reads who holds it.
   */
  const adoptGoogle = useCallback(async (hand: GoogleHandoff | null): Promise<'seat' | 'signup' | 'none'> => {
    if (!hand) return 'none';
    if (hand.signup?.ticket) return 'signup';
    if (!hand.access && !hand.refresh) return 'none';
    await adoptSession({ access: hand.access, refresh: hand.refresh, csrf: hand.csrf });
    try {
      await readSession();
    } catch { /* the seat stands on its own */ }
    return 'seat';
  }, [readSession]);

  const confirmOtp = useCallback(async (challenge: string, code: string): Promise<AuthResult> => {
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/otp/', {
        challenge, code, device_id: api.deviceId(),
      }));
      if (challengeOf(row)) return authFromData(row, 200);
      return await withSeat(row, 200);
    } catch (err) {
      if (err instanceof ApiError) return authFromData(rowOf(err.data), err.status);
      throw err;
    }
  }, [withSeat]);

  const resendOtp = useCallback(async (challenge: string): Promise<OtpResend> => {
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/otp/resend/', {
        challenge, device_id: api.deviceId(),
      }));
      return { challenge: challengeOf(row) || undefined, expiresIn: num(row.expires_in), resendIn: num(row.resend_in) };
    } catch (err) {
      if (err instanceof ApiError) {
        const row = rowOf(err.data);
        return { error: err.detail, resendIn: num(row.resend_in), retryIn: num(row.retry_in) };
      }
      throw err;
    }
  }, []);

  const signUp = useCallback(async (payload: SignupPayload): Promise<AuthResult> => {
    const ask = await botAnswer();
    if (ask.error) return { ok: false, detail: ask.error };
    const cfToken = ask.token;
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/signup/', {
        ...payload, device_id: api.deviceId(), cf_token: cfToken,
      }));
      if (challengeOf(row)) return authFromData(row, 201);
      return await withSeat(row, 201);
    } catch (err) {
      if (err instanceof ApiError) return authFromData(rowOf(err.data), err.status);
      throw err;
    }
  }, [botAnswer, withSeat]);

  const requestReset = useCallback(async (email: string): Promise<ResetAsk> => {
    const ask = await botAnswer();
    if (ask.error) return { error: ask.error };
    const cfToken = ask.token;
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/reset/', {
        email, device_id: api.deviceId(), cf_token: cfToken,
      }));
      return {
        challenge: challengeOf(row) || undefined,
        expiresIn: num(row.expires_in),
        resendIn: num(row.resend_in),
        detail: typeof row.detail === 'string' ? row.detail : undefined,
      };
    } catch (err) {
      if (err instanceof ApiError) return { error: err.detail };
      throw err;
    }
  }, [botAnswer]);

  const verifyReset = useCallback(async (challenge: string, code: string): Promise<ResetVerify> => {
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/reset/verify/', {
        challenge, code, device_id: api.deviceId(),
      }));
      return {
        ok: row.verified === true && typeof row.ticket === 'string',
        ticket: typeof row.ticket === 'string' ? row.ticket : undefined,
        detail: typeof row.detail === 'string' ? row.detail : undefined,
      };
    } catch (err) {
      if (err instanceof ApiError) {
        const row = rowOf(err.data);
        return { ok: false, error: err.detail, attemptsLeft: num(row.attempts_left) };
      }
      throw err;
    }
  }, []);

  const confirmReset = useCallback(async (
    challenge: string, password: string, ticket: string, email: string,
  ): Promise<ResetConfirm> => {
    try {
      const row = rowOf(await api.post<unknown>('/api/auth/reset/confirm/', {
        challenge, password, ticket, email, device_id: api.deviceId(),
      }));
      return { ok: true, detail: typeof row.detail === 'string' ? row.detail : undefined };
    } catch (err) {
      if (err instanceof ApiError) return { ok: false, error: err.detail };
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    // Asked before the network, because the clips the seat had running are the thing most
    // likely to outlive it: screens a stack left mounted keep their players alive, and a
    // reader who signs out or adds a seat would otherwise carry them into the next account.
    quietAll();
    try { await api.post('/api/auth/logout/'); } catch { /* the seat ends locally regardless */ }
    // The phone's address is dropped while the seat can still prove it owns it: the
    // door is scoped to the caller, so after the tokens are gone nobody can reach it.
    await forgetPush();
    await forgetSession();
    // The Google account this phone picked is let go too, so the next tap on the
    // button shows the chooser instead of walking straight back into the last one.
    await forgetGoogle();
    setMe(null);
  }, []);

  /**
   * The seat's own row is what the screens read their flags from, so a write is
   * folded into it instead of waiting on a re-read, and that is also how a refused
   * switch finds its way back to where it started.
   */
  const mergeMe = useCallback((patch: Record<string, unknown>) => {
    setMe(prev => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const featureLock = useCallback((key: FeatureName) => {
    // Only an explicit `false` closes a door. A meta read that never happened must
    // not grey a feature out, because the server would still take the write.
    if (features[key] !== false) return null;
    return { msg: t(OFF_KEYS[key]) };
  }, [features, t]);

  const suspensionLock = useCallback((kind: 'post' | 'listing' | 'comment', status?: string) => {
    if (status !== 'hidden' && status !== 'removed') return null;
    const what = t(kind === 'listing' ? 'dlisting' : kind === 'comment' ? 'dcomment' : 'dpost');
    return { msg: t('suspHold', { what }) };
  }, [t]);

  const value = useMemo(() => ({
    booted, me, lang, mode, theme, setLang, setMode, t, featureLock, suspensionLock,
    signIn, confirmOtp, resendOtp, signUp, requestReset, verifyReset, confirmReset, signOut, readSession, mergeMe,
    googleSignIn, googleToken, adoptGoogle,
  }), [booted, me, lang, mode, theme, setLang, setMode, t, featureLock, suspensionLock, signIn, confirmOtp, resendOtp, signUp, requestReset, verifyReset, confirmReset, signOut, readSession, mergeMe, googleSignIn, googleToken, adoptGoogle]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
