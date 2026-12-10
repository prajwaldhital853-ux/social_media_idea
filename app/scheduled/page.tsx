'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppShell from '@/components/AppShell';
import ScheduleSteps from '@/components/ScheduleSteps';
import ThemeToggle from '@/components/ThemeToggle';
import { useApp } from '@/lib/AppContext';
import { API_ENABLED } from '@/lib/api';
import { IC } from '@/lib/icons';
import { PAGED_WINDOW, useWindowed } from '@/lib/useWindowed';
import {
  ScheduledRow, cancelQueueItem, editQueueItem, farthestMs, fetchQueue,
  releaseQueueItem, soonestMs, waitLabel, whenLabel,
} from '@/lib/schedule';

// The waiting room. A member comes here to see what the site has promised to publish,
// and to change its mind before the clock does: a different minute, going out now, or
// nothing at all.
export default function ScheduledPage() {
  const { me, ready, showToast, showConfirm, t } = useApp();
  const [rows, setRows] = useState<ScheduledRow[]>([]);
  const [tail, setTail] = useState<{ cursor: string | null; more: boolean }>({ cursor: null, more: false });
  const [paging, setPaging] = useState(false);
  const [meta, setMeta] = useState({ open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [moving, setMoving] = useState('');
  const [draft, setDraft] = useState(0);
  /** Pages below the head are on screen, so a beat's re-read must not throw them away. */
  const paged = useRef(false);

  const read = useCallback(async () => {
    if (!API_ENABLED || !me) { setLoading(false); return; }
    const answer = await fetchQueue();
    // The head is the part that moves on its own: a row whose minute arrived leaves it
    // whether or not this tab is open. The reading below belongs to the reader, so it stays
    // under the new head instead of the page collapsing back to ten rows every beat.
    setRows(current => (paged.current
      ? [...answer.rows, ...current.filter(row => !answer.rows.some(x => x.id === row.id))]
      : answer.rows));
    if (!paged.current) setTail({ cursor: answer.nextCursor, more: answer.hasMore });
    setMeta({
      open: answer.open, ceiling: answer.ceiling,
      minLeadMinutes: answer.minLeadMinutes, maxDays: answer.maxDays,
    });
    setLoading(false);
  }, [me]);

  const older = useCallback(async () => {
    if (!tail.cursor || paging) return;
    setPaging(true);
    const answer = await fetchQueue(tail.cursor);
    paged.current = true;
    setRows(current => [...current, ...answer.rows.filter(row => !current.some(x => x.id === row.id))]);
    // A page that came back with nothing has said nothing about where the list ends, so the
    // shelf keeps its place and the next tap asks the same question again.
    if (answer.rows.length) setTail({ cursor: answer.nextCursor, more: answer.hasMore });
    setPaging(false);
  }, [tail.cursor, paging]);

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

  const move = async (row: ScheduledRow) => {
    if (!draft) { showToast('Pick a date and a time first.'); return; }
    setBusy(row.id);
    try {
      await editQueueItem(row.id, { publishAt: draft });
      setMoving('');
      showToast(`Now scheduled for ${whenLabel(draft)}, Nepal time.`);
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
  const farthest = farthestMs(meta.maxDays);

  // Ten at a time, which is the cut the door pages its answer by, so one step down the
  // shelf is exactly one round trip. One window over two sections: the queue is ordered by
  // the minute a post is promised to, so every waiting row is already at the head and a
  // page break can never split "Waiting" above something still sitting under "Already out".
  const { limit, pending, sentinel, hasMore } = useWindowed(waiting.length + decided.length, PAGE,
    'scheduled', { hasMore: tail.more, loading: paging, load: () => void older() }, PAGED_WINDOW);
  const openRows = waiting.slice(0, limit);
  const outRows = decided.slice(0, Math.max(0, limit - openRows.length));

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
          {moving === row.id ? (
            <div className="sched-move">
              <ScheduleSteps
                value={Math.max(draft, soonest)}
                min={soonest}
                max={farthest}
                onChange={setDraft}
                onConfirm={() => void move(row)}
                onCancel={() => setMoving('')}
                busy={busy === row.id}
                confirmLabel="Save this time"
              />
            </div>
          ) : (
            <div className="sched-actions">
              {open && <>
                <button type="button" className="wallet-quiet" disabled={busy === row.id}
                  onClick={() => { setDraft(Math.max(row.at, soonest)); setMoving(row.id); }}>Change time</button>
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
                ? `${meta.open} of ${meta.ceiling} waiting, Nepal time · the site publishes them even with this tab closed`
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
          <p>Open the composer, write your post, and choose Schedule for later to pick a minute for it.</p>
          <Link className="empty-state-cta" href="/create">Write a post</Link>
        </div>
      ) : (
        <section className="sched-list">
          {openRows.length > 0 && (
            <>
              <h2 className="sched-section">Waiting ({waiting.length})</h2>
              {openRows.map(row => card(row, true))}
            </>
          )}
          {outRows.length > 0 && (
            <>
              <h2 className="sched-section">Already out</h2>
              {outRows.map(row => card(row, false))}
            </>
          )}
          {pending && hasMore && (
            <div className="wallet-rows" aria-hidden="true"><i className="wallet-skel" /></div>
          )}
          {hasMore && <div ref={sentinel} className="feed-sentinel" aria-hidden="true" />}
          {tail.more && (
            <div className="chat-older">
              <button type="button" className="chat-older-btn" disabled={paging} onClick={() => void older()}>
                {t('loadMore')}
              </button>
            </div>
          )}
        </section>
      )}
    </AppShell>
  );
}

/** The door's own page size, kept in step with it so one screen step is one round trip. */
const PAGE = 10;

const STATUS: Record<ScheduledRow['status'], string> = {
  queued: 'Waiting', sending: 'Publishing', published: 'Published', failed: 'Not published',
};
