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
  open: number;
  ceiling: number;
  minLeadMinutes: number;
  maxDays: number;
}

const EMPTY: QueueAnswer = { rows: [], open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90 };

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

export async function fetchQueue(): Promise<QueueAnswer> {
  try {
    const data = await api.get('/api/posts/scheduled/');
    return {
      rows: (data.results || []).map(rowOf),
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

/** The day name a chip wears: today's date reads as "Today" rather than as a number. */
export function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  const tomorrow = new Date(today.getTime() + 86400000);
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Just the clock, for a step that has already settled its day. */
export function clockLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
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

/** "12 Dec 2026, 7:30 pm" in whatever calendar the reader's browser was set up for. */
export function whenLabel(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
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
