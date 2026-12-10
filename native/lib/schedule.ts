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
  open: number;
  ceiling: number;
  minLeadMinutes: number;
  maxDays: number;
}

const EMPTY: QueueAnswer = { rows: [], open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90 };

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

/** The shelf's answer. An unreadable queue reads as an empty one, which leaves the door open. */
export async function fetchQueue(): Promise<QueueAnswer> {
  try {
    const data = await api.get<Record<string, unknown>>('/api/posts/scheduled/');
    const results = Array.isArray(data.results) ? data.results as Record<string, unknown>[] : [];
    return {
      rows: results.map(rowOf),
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

/** "Fri 12 Dec 2026, 8:30 pm" without pulling a date library into the bundle. */
export function whenLabel(ms: number): string {
  if (!ms) return '';
  const d = new Date(ms);
  const hour = d.getHours() % 12 || 12;
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${hour}:${minute} ${d.getHours() < 12 ? 'am' : 'pm'}`;
}

/** The day name a chip wears: today's date reads as "Today" rather than as a number. */
export function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  const tomorrow = new Date(today.getTime() + 86400000);
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function clockLabel(ms: number): string {
  const d = new Date(ms);
  const hour = d.getHours() % 12 || 12;
  return `${hour}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`;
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
