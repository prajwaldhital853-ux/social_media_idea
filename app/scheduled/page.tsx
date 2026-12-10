'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import AppShell from '@/components/AppShell';
import ThemeToggle from '@/components/ThemeToggle';
import { useApp } from '@/lib/AppContext';
import { API_ENABLED } from '@/lib/api';
import { IC } from '@/lib/icons';
import {
  ScheduledRow, cancelQueueItem, editQueueItem, fetchQueue, fromInputValue, inputValue,
  releaseQueueItem, soonestMs, waitLabel, whenLabel,
} from '@/lib/schedule';

// The waiting room. A member comes here to see what the site has promised to publish,
// and to change its mind before the clock does: a different minute, going out now, or
// nothing at all.
export default function ScheduledPage() {
  const { me, ready, showToast, showConfirm } = useApp();
  const [rows, setRows] = useState<ScheduledRow[]>([]);
  const [meta, setMeta] = useState({ open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [moving, setMoving] = useState<{ id: string; value: string } | null>(null);

  const read = useCallback(async () => {
    if (!API_ENABLED || !me) { setLoading(false); return; }
    const answer = await fetchQueue();
    setRows(answer.rows);
    setMeta({
      open: answer.open, ceiling: answer.ceiling,
      minLeadMinutes: answer.minLeadMinutes, maxDays: answer.maxDays,
    });
    setLoading(false);
  }, [me]);

  useEffect(() => { void read(); }, [read]);

  // The server's clock is what publishes a row, so an open screen has to re-read: a card
  // that says "in 2 min" after it went out is the page lying, not the queue.
  useEffect(() => {
    if (!me || !API_ENABLED) return undefined;
    const beat = setInterval(() => void read(), 30000);
    const wake = () => { if (document.visibilityState === 'visible') void read(); };
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(beat); document.removeEventListener('visibilitychange', wake); };
  }, [me, read]);

  const say = (err: unknown, fallback: string) =>
    showToast(err instanceof Error && err.message ? err.message : fallback);

  const release = async (row: ScheduledRow) => {
    setBusy(row.id);
    try {
      await releaseQueueItem(row.id);
      await read();
    } catch (err) {
      say(err, 'That post could not be published just now.');
      await read();
    } finally {
      setBusy('');
    }
  };

  const cancel = (row: ScheduledRow) => {
    showConfirm('Take this post out of the queue? Nothing is charged back.', async () => {
      setBusy(row.id);
      try {
        await cancelQueueItem(row.id);
        setRows(current => current.filter(x => x.id !== row.id));
        showToast('Removed from your scheduled posts.');
      } catch (err) {
        say(err, 'That post could not be cancelled.');
        await read();
      } finally {
        setBusy('');
      }
    });
  };

  const move = async (row: ScheduledRow, value: string) => {
    const at = fromInputValue(value);
    if (!Number.isFinite(at)) { showToast('Pick a date and a time first.'); return; }
    setBusy(row.id);
    try {
      await editQueueItem(row.id, { publishAt: at });
      setMoving(null);
      showToast(`Now scheduled for ${whenLabel(at)}.`);
      await read();
    } catch (err) {
      say(err, 'That time was refused.');
      await read();
    } finally {
      setBusy('');
    }
  };

  const waiting = rows.filter(r => r.status === 'queued' || r.status === 'sending');
  const decided = rows.filter(r => r.status === 'published' || r.status === 'failed');
  const soonest = soonestMs(meta.minLeadMinutes);

  const card = (row: ScheduledRow, open: boolean) => {
    const first = row.media[0];
    return (
      <article className="sched-card" key={row.id}>
        <div className="sched-shot">
          {first
            ? (first.kind === 'video'
              ? <video src={first.url} muted playsInline preload="metadata" />
              : <img src={first.url} alt="" loading="lazy" />)
            : <span className="sched-shot-words">{IC.img}</span>}
          {row.media.length > 1 && <b className="sched-shot-n">{row.media.length}</b>}
        </div>
        <div className="sched-main">
          <header className="sched-head">
            <b className="sched-when">{whenLabel(row.at)}</b>
            <span className={`sched-chip ${row.status}`}>{STATUS[row.status]}</span>
          </header>
          <p className="sched-text">{row.text || 'A post with no words.'}</p>
          {open ? (
            <span className="sched-note">
              {row.status === 'sending' ? 'Going out now.' : waitLabel(row.at)}
              {row.holds > 0 && row.detail ? ` · ${row.detail}` : ''}
            </span>
          ) : (
            <span className={`sched-note${row.status === 'failed' ? ' bad' : ''}`}>
              {row.status === 'failed' ? row.detail : 'Live on your profile.'}
            </span>
          )}
          {moving?.id === row.id ? (
            <div className="sched-move">
              <input
                type="datetime-local"
                aria-label="New publish time"
                value={moving.value}
                min={inputValue(soonest)}
                onChange={e => setMoving({ id: row.id, value: e.target.value })}
              />
              <button type="button" className="wallet-button" disabled={busy === row.id}
                onClick={() => void move(row, moving.value)}>Save time</button>
              <button type="button" className="wallet-quiet" onClick={() => setMoving(null)}>Keep</button>
            </div>
          ) : (
            <div className="sched-actions">
              {open && <>
                <button type="button" className="wallet-quiet" disabled={busy === row.id}
                  onClick={() => setMoving({ id: row.id, value: inputValue(row.at) })}>Change time</button>
                <button type="button" className="wallet-button" disabled={busy === row.id}
                  onClick={() => void release(row)}>Publish now</button>
                <button type="button" className="wallet-quiet danger" disabled={busy === row.id}
                  onClick={() => cancel(row)}>Cancel</button>
              </>}
              {row.status === 'published' && row.postId && (
                <Link className="wallet-quiet" href={`/post/${row.postId}`}>See the post</Link>
              )}
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <AppShell>
      <header className="header home-header">
        <div className="home-header-row">
          <div className="home-header-copy">
            <div className="header-title">Scheduled posts</div>
            <p className="header-sub">
              {me && API_ENABLED
                ? `${meta.open} of ${meta.ceiling} waiting · the site publishes them even with this tab closed`
                : 'Write a post now and let the site publish it later.'}
            </p>
          </div>
          <div className="header-actions"><ThemeToggle compact /></div>
        </div>
      </header>

      {!me ? (ready ? (
        <div className="feed-empty">
          <p>Sign in to see the posts you have scheduled.</p>
          <Link href="/login">Sign in</Link>
        </div>
      ) : null) : !API_ENABLED ? (
        <div className="empty-state">
          <span className="empty-state-icon">{IC.calendar}</span>
          <h2>Scheduling needs the live site</h2>
          <p>A scheduled post is published by the server's clock, so this build has nowhere to keep the promise.</p>
        </div>
      ) : loading ? (
        <div className="wallet-rows" aria-hidden="true"><i className="wallet-skel" /><i className="wallet-skel" /></div>
      ) : rows.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state-icon">{IC.calendar}</span>
          <h2>Nothing is waiting</h2>
          <p>Open the composer, write your post, and turn on Schedule to pick a minute for it.</p>
          <Link className="empty-state-cta" href="/create">Write a post</Link>
        </div>
      ) : (
        <section className="sched-list">
          {waiting.length > 0 && (
            <>
              <h2 className="sched-section">Waiting ({waiting.length})</h2>
              {waiting.map(row => card(row, true))}
            </>
          )}
          {decided.length > 0 && (
            <>
              <h2 className="sched-section">Already out</h2>
              {decided.map(row => card(row, false))}
            </>
          )}
        </section>
      )}
    </AppShell>
  );
}

const STATUS: Record<ScheduledRow['status'], string> = {
  queued: 'Waiting', sending: 'Publishing', published: 'Published', failed: 'Not published',
};
