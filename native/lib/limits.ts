import { api } from './api';

/**
 * The console's post-limits desk, read at the same door the member site reads it.
 * The site keeps the shipped numbers in its seed until `/api/meta/` answers, and a
 * page that opened before the answer still composes with those; the app does the
 * same, so a post written in the first second is not held to a different ceiling
 * than one written a minute later.
 */
export interface Limits {
  textChars: number;
  photoCount: number;
  photoMb: number;
  videoCount: number;
  videoSeconds: number;
  videoMb: number;
}

export const SHIPPED: Limits = {
  textChars: 2000,
  photoCount: 4,
  photoMb: 5,
  videoCount: 1,
  videoSeconds: 60,
  videoMb: 150,
};

const num = (raw: unknown, fallback: number): number => {
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};

/** `mapSettings(meta).limits`, for the half the composer and the picker need. */
export function limitsOf(config: unknown): Limits {
  const row = (config || {}) as Record<string, any>;
  const limits = (row.limits || {}) as Record<string, any>;
  const desk = num(limits.video?.each_mb, SHIPPED.videoMb);
  const store = num(limits.video?.store_mb, 0);
  return {
    textChars: num(limits.text?.characters, SHIPPED.textChars),
    photoCount: num(limits.photo?.per_post, SHIPPED.photoCount),
    photoMb: num(limits.photo?.each_mb, SHIPPED.photoMb),
    videoCount: num(limits.video?.per_post, SHIPPED.videoCount),
    videoSeconds: num(limits.video?.seconds, SHIPPED.videoSeconds),
    videoMb: store > 0 ? Math.min(desk, store) : desk,
  };
}

export async function fetchLimits(): Promise<Limits> {
  try {
    return limitsOf(await api.get<unknown>('/api/meta/'));
  } catch {
    // A meta read that failed leaves every ceiling at its shipped number, as on the site.
    return SHIPPED;
  }
}

/** `PromoPackage` on the site: one door a campaign can be bought through. */
export interface PromoPackage {
  id: string;
  name: string;
  coins: number;
  days: number;
  reach: string;
}

/** The seed's own three, which is what the member site shows before `/api/meta/` answers. */
export const SHIPPED_PACKAGES: PromoPackage[] = [
  { id: 'pk_starter', name: 'Starter', coins: 100, days: 3, reach: 'Up to 3,000 people' },
  { id: 'pk_growth', name: 'Growth', coins: 300, days: 7, reach: 'Up to 12,000 people' },
  { id: 'pk_prime', name: 'Prime', coins: 800, days: 14, reach: 'Up to 40,000 people' },
];

/** `mapSettings(meta).packages`, at the same door and with the same fallback. */
export function packagesOf(config: unknown): PromoPackage[] {
  const row = (config || {}) as Record<string, any>;
  const packs = (row.packages || []) as Array<Record<string, any>>;
  if (!packs.length) return SHIPPED_PACKAGES;
  return packs.map(p => ({
    id: String(p.id ?? ''),
    name: String(p.name || ''),
    coins: num(p.coins, 0),
    days: num(p.days, 0),
    reach: String(p.reach || ''),
  }));
}

export async function fetchPackages(): Promise<PromoPackage[]> {
  try {
    return packagesOf(await api.get<unknown>('/api/meta/'));
  } catch {
    return SHIPPED_PACKAGES;
  }
}
