import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, loadIdentity } from './api';
import { I18N, TranslationKey } from './i18n';
import { dark, light, type Mode, type Theme } from './theme';

const LANG_KEY = 'exposing.native.lang';

export interface Me {
  id: number;
  username: string;
  email?: string;
  name?: string;
  avatar?: string;
  [key: string]: unknown;
}

export interface Challenge {
  challenge: string;
  email_hint?: string;
}

interface AppCtx {
  booted: boolean;
  me: Me | null;
  lang: 'en' | 'ne';
  mode: Mode;
  theme: Theme;
  setLang(lang: 'en' | 'ne'): void;
  t(key: TranslationKey, vars?: Record<string, unknown>): string;
  signIn(email: string, password: string): Promise<Challenge | null>;
  confirmOtp(challenge: string, code: string): Promise<void>;
  signOut(): Promise<void>;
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
  const mode: Mode = Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
  const theme = mode === 'dark' ? dark : light;

  useEffect(() => {
    (async () => {
      await loadIdentity();
      try {
        const stored = await AsyncStorage.getItem(LANG_KEY);
        if (stored === 'ne' || stored === 'en') setLangState(stored);
      } catch { /* no language kept yet */ }
      try {
        const row = await api.get<Me>('/api/auth/me/');
        if (row && typeof row.id === 'number') setMe(row);
      } catch { /* signed out, or the network is away */ }
      setBooted(true);
    })();
  }, []);

  const setLang = useCallback((next: 'en' | 'ne') => {
    setLangState(next);
    void AsyncStorage.setItem(LANG_KEY, next);
  }, []);

  const t = useCallback((key: TranslationKey, vars?: Record<string, unknown>) => {
    let s = ((I18N[lang] as Record<string, string>)[key] || (I18N.en as Record<string, string>)[key] || key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v));
    }
    return s;
  }, [lang]);

  const signIn = useCallback(async (email: string, password: string): Promise<Challenge | null> => {
    const data = await api.post<Record<string, unknown>>('/api/auth/login/', {
      email, password, device_id: api.deviceId(),
    });
    if (data && typeof data.challenge === 'string') {
      return {
        challenge: data.challenge,
        email_hint: typeof data.email_hint === 'string' ? data.email_hint : undefined,
      };
    }
    const row = await api.get<Me>('/api/auth/me/');
    if (row && typeof row.id === 'number') setMe(row);
    return null;
  }, []);

  const confirmOtp = useCallback(async (challenge: string, code: string) => {
    await api.post('/api/auth/otp/', { challenge, code, device_id: api.deviceId() });
    const row = await api.get<Me>('/api/auth/me/');
    if (row && typeof row.id === 'number') setMe(row);
  }, []);

  const signOut = useCallback(async () => {
    try { await api.post('/api/auth/logout/'); } catch { /* the seat ends locally regardless */ }
    setMe(null);
  }, []);

  const value = useMemo(() => ({
    booted, me, lang, mode, theme, setLang, t, signIn, confirmOtp, signOut,
  }), [booted, me, lang, mode, theme, setLang, t, signIn, confirmOtp, signOut]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
