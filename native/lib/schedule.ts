/**
 * The queue, on the phone.
 *
 * A scheduled post is held by the server and published by its clock, which is the whole
 * answer to the question the composer's copy makes: yes, it goes out with the app shut,
 * because the app is not what publishes it. The rows therefore live on the server and are
 * read through these four doors rather than riding in `db` with the posts, so a draft that
 * has not reached its minute can never appear in a feed, on a profile or in a search.
 *
 * `publish_at` always leaves as an absolute instant with its offset, so a minute chosen on
 * a phone in Doha is the same minute the server counts.
 */

import { api } from './api';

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

const STATUSES: ScheduleStatus[] = ['queued', 'sending', 'published', 'failed'];

function rowOf(raw: Record<string, unknown>): ScheduledRow {
  const status = String(raw.status || 'queued');
  return {
    id: String(raw.id),
    text: String(raw.text || ''),
    audience: raw.audience === 'followers' ? 'followers' : 'public',
    media: Array.isArray(raw.media) ? raw.media as ScheduledRow['media'] : [],
    at: raw.publish_at ? new Date(String(raw.publish_at)).getTime() : 0,
    status: (STATUSES.includes(status as ScheduleStatus) ? status : 'queued') as ScheduleStatus,
    detail: String(raw.detail || ''),
    holds: Number(raw.holds) || 0,
    postId: raw.post ? String(raw.post) : null,
    ts: raw.created_at ? new Date(String(raw.created_at)).getTime() : 0,
  };
}

/** One page of the queue. With no cursor this is the head: every waiting post, then the most
 *  recent of what already went out. An unreadable queue reads as an empty one, which leaves the
 *  door open. */
export async function fetchQueue(cursor?: string | null): Promise<QueueAnswer> {
  try {
    const data = await api.get<Record<string, unknown>>('/api/posts/scheduled/', cursor ? { cursor } : undefined);
    const results = Array.isArray(data.results) ? data.results as Record<string, unknown>[] : [];
    return {
      rows: results.map(rowOf),
      nextCursor: data.next_cursor ? String(data.next_cursor) : null,
      hasMore: data.has_more === true,
      open: Number(data.open) || 0,
      ceiling: Number(data.ceiling) || EMPTY.ceiling,
      minLeadMinutes: Number(data.min_lead_minutes) || EMPTY.minLeadMinutes,
      maxDays: Number(data.max_days) || EMPTY.maxDays,
    };
  } catch {
    return EMPTY;
  }
}

export interface QueueWrite {
  text: string;
  audience?: string;
  mood?: string;
  place?: string;
  category?: string;
  media: Array<{ kind: string; url: string; duration?: number; width?: number; height?: number }>;
  publishAt: number;
}

export async function schedulePost(input: QueueWrite): Promise<ScheduledRow> {
  const raw = await api.post<Record<string, unknown>>('/api/posts/scheduled/', {
    text: input.text,
    audience: input.audience === 'followers' ? 'followers' : 'public',
    mood: input.mood || '',
    place: input.place || '',
    category: input.category || '',
    media: input.media,
    publish_at: new Date(input.publishAt).toISOString(),
  });
  return rowOf(raw);
}

/** Only the keys that were given are sent: the server leaves the rest of the row alone. */
export async function editQueueItem(
  id: string, patch: { text?: string; audience?: string; publishAt?: number },
): Promise<ScheduledRow> {
  const body: Record<string, unknown> = {};
  if (patch.text !== undefined) body.text = patch.text;
  if (patch.audience !== undefined) body.audience = patch.audience;
  if (patch.publishAt !== undefined) body.publish_at = new Date(patch.publishAt).toISOString();
  return rowOf(await api.patch<Record<string, unknown>>(`/api/posts/scheduled/${id}/`, body));
}

export async function releaseQueueItem(id: string): Promise<ScheduledRow> {
  return rowOf(await api.post<Record<string, unknown>>(`/api/posts/scheduled/${id}/release/`));
}

export function cancelQueueItem(id: string) {
  return api.del<unknown>(`/api/posts/scheduled/${id}/`);
}

/**
 * Kathmandu wall clock.
 *
 * Every time the queue shows or takes is a Nepal time, whatever clock the phone is set to,
 * so a member in Doha who picks 7:30 pm means the 7:30 pm their family back home sees the
 * post at. The instant sent to the server stays absolute, so the promise is exact and only
 * the calendar it is read off is pinned here. Nepal has held +05:45 with no DST change since
 * 1986, so the offset is a constant rather than a lookup, and none of this needs Intl.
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

/** A day taken from `nptDayStart` plus a Kathmandu hour and minute. */
export function nptOn(dayStartMs: number, hour: number, minute: number): number {
  return dayStartMs + hour * 3600000 + minute * 60000;
}

/** The earliest minute the server will accept, with the seconds rounded off. */
export function soonestMs(minutes: number): number {
  const d = new Date(Date.now() + minutes * 60000);
  d.setSeconds(0, 0);
  return d.getTime();
}

export function farthestMs(days: number): number {
  return Date.now() + days * 86400000;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const sameDay = (a: WallClock, b: WallClock) =>
  a.year === b.year && a.month === b.month && a.day === b.day;

/** "Fri 12 Dec 2026, 8:30 pm" on the Nepal calendar, without a date library in the bundle. */
export function whenLabel(ms: number): string {
  if (!ms) return '';
  const p = nptOf(ms);
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month]} ${p.year}, ${clockLabel(ms)}`;
}

/** The day name a chip wears: today's date reads as "Today" rather than as a number. */
export function dayLabel(ms: number): string {
  const p = nptOf(ms);
  const now = nptOf(Date.now());
  if (sameDay(p, now)) return 'Today';
  if (sameDay(p, nptOf(nptAt(now.year, now.month, now.day + 1)))) return 'Tomorrow';
  return `${DAYS[p.weekday]} ${p.day} ${MONTHS[p.month]}`;
}

export function clockLabel(ms: number): string {
  const p = nptOf(ms);
  return `${p.hour % 12 || 12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'}`;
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
