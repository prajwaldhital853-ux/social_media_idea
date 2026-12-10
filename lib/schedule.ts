/**
 * The queue: a post written now and promised to a later minute.
 *
 * The rows live on the server, not in `db`, for one reason. A scheduled post is not
 * readable by anybody until its time arrives — not by the feed, not by the author's own
 * profile, not by a crawler — and putting it in the post lists would mean every one of
 * those shelves learning to filter it back out. So this module owns its own four doors,
 * and the shelf and the composer both read through it.
 *
 * `publish_at` always leaves as an absolute instant with an offset, which is what makes
 * the promise mean the same thing on a phone in Doha and the clock the server keeps.
 */

import { api } from '@/lib/api';
import { mediaPayload } from '@/lib/dto';
import type { Media } from '@/lib/types';

export type ScheduleStatus = 'queued' | 'sending' | 'published' | 'failed';

export interface ScheduledRow {
  id: string;
  text: string;
  audience: 'public' | 'followers';
  media: Array<{ kind: 'image' | 'video'; url: string; duration?: number | null; width?: number | null; height?: number | null }>;
  at: number;
  status: ScheduleStatus;
  detail: string;
  holds: number;
  postId?: string | null;
  ts: number;
}

export interface QueueAnswer {
  rows: ScheduledRow[];
  /** Where the next page of history starts, and whether there is one. */
  nextCursor: string | null;
  hasMore: boolean;
  open: number;
  ceiling: number;
  minLeadMinutes: number;
  maxDays: number;
}

const EMPTY: QueueAnswer = {
  rows: [], nextCursor: null, hasMore: false,
  open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90,
};

function rowOf(raw: any): ScheduledRow {
  return {
    id: String(raw.id),
    text: raw.text || '',
    audience: raw.audience === 'followers' ? 'followers' : 'public',
    media: Array.isArray(raw.media) ? raw.media : [],
    at: raw.publish_at ? new Date(raw.publish_at).getTime() : 0,
    status: (['queued', 'sending', 'published', 'failed'].includes(raw.status) ? raw.status : 'queued') as ScheduleStatus,
    detail: raw.detail || '',
    holds: Number(raw.holds) || 0,
    postId: raw.post ? String(raw.post) : null,
    ts: raw.created_at ? new Date(raw.created_at).getTime() : 0,
  };
}

/** One page of the queue. With no cursor this is the head: every waiting post, then the
 *  most recent of what already went out. */
export async function fetchQueue(cursor?: string | null): Promise<QueueAnswer> {
  try {
    const data = await api.get('/api/posts/scheduled/', cursor ? { cursor } : undefined);
    return {
      rows: (data.results || []).map(rowOf),
      nextCursor: data.next_cursor || null,
      hasMore: data.has_more === true,
      open: data.open ?? 0,
      ceiling: data.ceiling ?? EMPTY.ceiling,
      minLeadMinutes: data.min_lead_minutes ?? EMPTY.minLeadMinutes,
      maxDays: data.max_days ?? EMPTY.maxDays,
    };
  } catch {
    return EMPTY;
  }
}

/** Write a scheduled post. Rejects with the server's own sentence on `data.detail`. */
export async function schedulePost(input: {
  text: string; audience: string; mood?: string; place?: string; category?: string;
  media: Media[]; publishAt: number;
}): Promise<ScheduledRow> {
  const raw = await api.post('/api/posts/scheduled/', {
    text: input.text,
    audience: input.audience === 'followers' ? 'followers' : 'public',
    mood: input.mood || '',
    place: input.place || '',
    category: input.category || '',
    media: mediaPayload(input.media),
    publish_at: new Date(input.publishAt).toISOString(),
  });
  return rowOf(raw);
}

export async function editQueueItem(id: string, patch: Record<string, any>): Promise<ScheduledRow> {
  const body: Record<string, any> = { ...patch };
  if (typeof body.publishAt === 'number') {
    body.publish_at = new Date(body.publishAt).toISOString();
    delete body.publishAt;
  }
  if (Array.isArray(body.media)) {
    body.media = mediaPayload(body.media as Media[]);
  }
  return rowOf(await api.patch(`/api/posts/scheduled/${id}/`, body));
}

export async function releaseQueueItem(id: string): Promise<ScheduledRow> {
  return rowOf(await api.post(`/api/posts/scheduled/${id}/release/`));
}

export function cancelQueueItem(id: string): Promise<unknown> {
  return api.del(`/api/posts/scheduled/${id}/`);
}

/**
 * Kathmandu wall clock.
 *
 * Every time this feature shows or takes is a Nepal time, whatever clock the reader's phone
 * is set to: a member in Doha who picks 7:30 pm means the 7:30 pm their family back home
 * will see the post at. The instant that goes to the server is still absolute, so the
 * promise is exact — only the calendar it is read off is pinned here. Nepal has held
 * +05:45 without a DST change since 1986, so the offset is a constant rather than a lookup.
 */
export const NPT_OFFSET_MS = (5 * 60 + 45) * 60000;
export const NPT_ZONE_LABEL = 'Nepal time (UTC+5:45)';

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

export function nptOf(ms: number): WallClock {
  const d = new Date(ms + NPT_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

/** The instant that reads as this Kathmandu date and time. Out-of-range parts roll over. */
export function nptAt(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month, day, hour, minute) - NPT_OFFSET_MS;
}

/** Midnight in Kathmandu on the day `ms` falls in. */
export function nptDayStart(ms: number): number {
  const p = nptOf(ms);
  return nptAt(p.year, p.month, p.day);
}

/** A day already taken from `nptDayStart` plus a Kathmandu hour and minute. */
export function nptOn(dayStartMs: number, hour: number, minute: number): number {
  return dayStartMs + hour * 3600000 + minute * 60000;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The day name a chip wears: today's date reads as "Today" rather than as a number. */
export function dayLabel(ms: number): string {
  const p = nptOf(ms);
  const now = nptOf(Date.now());
  const sameDay = (a: WallClock, b: WallClock) => a.year === b.year && a.month === b.month && a.day === b.day;
  if (sameDay(p, now)) return 'Today';
  if (sameDay(p, nptOf(nptAt(now.year, now.month, now.day + 1)))) return 'Tomorrow';
  return `${DAY_NAMES[p.weekday]} ${p.day} ${MONTH_NAMES[p.month]}`;
}

/** Just the clock, for a step that has already settled its day. */
export function clockLabel(ms: number): string {
  const p = nptOf(ms);
  return `${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'}`;
}

/** The earliest minute the server will accept, rounded up so the field never lies. */
export function soonestMs(minutes: number): number {
  const d = new Date(Date.now() + minutes * 60000);
  d.setSeconds(0, 0);
  return d.getTime();
}

export function farthestMs(days: number): number {
  return Date.now() + days * 86400000;
}

/** "12 Dec 2026, 7:30 pm", read off the Kathmandu calendar. */
export function whenLabel(ms: number): string {
  if (!ms) return '';
  const p = nptOf(ms);
  return `${p.day} ${MONTH_NAMES[p.month]} ${p.year}, ${clockLabel(ms)}`;
}

/** How long a reader has to wait, in the one unit that carries the message. */
export function waitLabel(ms: number): string {
  const left = ms - Date.now();
  if (left <= 0) return 'going out now';
  const minutes = Math.round(left / 60000);
  if (minutes < 60) return `in ${Math.max(1, minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}
