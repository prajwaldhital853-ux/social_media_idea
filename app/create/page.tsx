'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import ScheduleSteps from '@/components/ScheduleSteps';
import { useApp } from '@/lib/AppContext';
import Avatar from '@/components/Avatar';
import { IC } from '@/lib/icons';
import { Media } from '@/lib/types';
import { uid, fmtDur } from '@/lib/utils';
import { mediaFromFile } from '@/lib/mediaFile';
import { takeCreateDraft } from '@/lib/draftMedia';
import { goBack } from '@/lib/navStack';
import { API_ENABLED } from '@/lib/api';
import { farthestMs, fetchQueue, schedulePost, soonestMs, whenLabel } from '@/lib/schedule';

const PLACES = ['Kathmandu', 'Pokhara', 'Lalitpur', 'Bhaktapur', 'Chitwan', 'Butwal', 'Dharan', 'Nepalgunj'];
const MOODS = [
  { emoji: '😊', label: 'happy' },
  { emoji: '🥰', label: 'loved' },
  { emoji: '😇', label: 'blessed' },
  { emoji: '🤩', label: 'excited' },
  { emoji: '🙏', label: 'grateful' },
  { emoji: '😌', label: 'calm' },
  { emoji: '🎉', label: 'festive' },
  { emoji: '😴', label: 'tired' }
];
/** The ring only ever reports a stage the app is really in: sent, or confirmed. */
const PUBLISHING = 12;
const PUBLISHED = 100;

export default function CreatePostPage() {
  const router = useRouter();
  const { me, addPost, showToast, ready, db } = useApp();
  // The console's post limits desk decides what one post may hold; the seed
  // carries its shipped numbers until the first config answer replaces them.
  const limits = db.settings.limits;
  const [text, setText] = useState('');
  const [media, setMedia] = useState<Media[]>([]);
  const [mood, setMood] = useState('');
  const [place, setPlace] = useState('');
  const [placeDraft, setPlaceDraft] = useState('');
  const [panel, setPanel] = useState<'location' | 'feeling' | null>(null);
  const [audience, setAudience] = useState<'public' | 'followers'>('public');
  const [audienceOpen, setAudienceOpen] = useState(false);
  const [kind, setKind] = useState<'post' | 'reel'>('post');
  const [publishKind, setPublishKind] = useState<'post' | 'reel'>('post');
  const [progress, setProgress] = useState<number | null>(null);
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The page publishes now unless the reader asks it to wait, so `sched` is the door and
  // `plan` is only ever the minute the three steps actually confirmed.
  const [sched, setSched] = useState(false);
  const [plan, setPlan] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [queue, setQueue] = useState<{ open: number; ceiling: number; minLeadMinutes: number; maxDays: number } | null>(null);
  // The send can outlast anyone's patience, so the overlay hands back an escape
  // after a few seconds. Dismissing keeps the draft and abandons the wait; if
  // the send still lands, the toast says so instead of a page jump.
  const [escapable, setEscapable] = useState(false);
  const dismissedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Only after the session is known: a cold load of this URL restores the sign-in
  // a beat later, and redirecting before that throws away a signed-in user's draft.
  useEffect(() => {
    if (ready && !me) router.replace('/login');
  }, [ready, me, router]);

  useEffect(() => {
    const draft = takeCreateDraft();
    if (draft) {
      setMedia(draft.media);
      setKind(draft.kind);
    }
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
  }, [text]);

  useEffect(() => {
    if (!audienceOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.audience-wrap')) setAudienceOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAudienceOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [audienceOpen]);

  // The queue is read the moment the page opens, so a person finds out there is no slot
  // left while they are still writing, not after the caption is finished.
  useEffect(() => {
    if (!API_ENABLED) return undefined;
    let live = true;
    void fetchQueue().then(answer => {
      if (live) setQueue({
        open: answer.open, ceiling: answer.ceiling,
        minLeadMinutes: answer.minLeadMinutes, maxDays: answer.maxDays,
      });
    });
    return () => { live = false; };
  }, []);

  // The window is re-measured the moment the reader asks to wait, because a draft left on
  // screen for an hour has moved its own earliest minute along with it.
  const soonest = soonestMs(queue?.minLeadMinutes ?? 15);
  const farthest = farthestMs(queue?.maxDays ?? 90);
  const slotsFree = queue ? Math.max(0, queue.ceiling - queue.open) : 3;
  const slotsLeft = !queue || slotsFree > 0;
  const chooseMode = (next: boolean) => {
    if (!next) {
      setSched(false);
      setPlan(0);
      return;
    }
    if (!slotsLeft) {
      showToast(`All ${queue?.ceiling ?? 3} of your waiting posts are used.`);
      return;
    }
    setSched(true);
  };

  const photoCount = media.filter(m => m.type === 'image').length;
  const videoCount = media.filter(m => m.type === 'video').length;
  const atCap = photoCount >= limits.photoCount && videoCount >= limits.videoCount;
  const accept = photoCount >= limits.photoCount ? 'video/*' : videoCount >= limits.videoCount ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,video/*';

  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError('');
    const next = [...media];
    try {
      for (const file of Array.from(files)) {
        const video = file.type.startsWith('video/');
        if (video && next.filter(m => m.type === 'video').length >= limits.videoCount) throw new Error(`Up to ${limits.videoCount} videos per post, remove a clip first.`);
        if (!video && next.filter(m => m.type === 'image').length >= limits.photoCount) throw new Error(`You can attach up to ${limits.photoCount} photos.`);
        setUpload({ name: file.name, pct: 0 });
        next.push(await mediaFromFile(file, (sent, total) => {
          setUpload({ name: file.name, pct: total > 0 ? Math.min(99, Math.round((sent / total) * 100)) : 0 });
        }, { photoMb: limits.photoMb, videoMb: limits.videoMb, videoSeconds: limits.videoSeconds }));
      }
      setMedia(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This file could not be opened. Try another one.');
    } finally {
      setBusy(false);
      setUpload(null);
    }
  };

  const removeMedia = (index: number) => setMedia(prev => prev.filter((_, i) => i !== index));

  const canPost = !busy && !placing && progress === null && (text.trim().length > 0 || media.length > 0)
    && (!sched || (plan >= soonest && plan <= farthest));

  const publish = async (kind: 'post' | 'reel') => {
    if (!me || !canPost) return;
    if (kind === 'reel' && videoCount === 0) {
      setError('Attach a video first to publish a reel.');
      return;
    }
    // A scheduled post is the same write with a later clock: the media is already uploaded,
    // the server holds the row, and the site publishes it when its minute comes even if this
    // tab is shut.
    if (plan) {
      if (plan < soonest) {
        setError('That minute has already gone by. Pick a later time.');
        setPlan(0);
        return;
      }
      setPlacing(true);
      const when = whenLabel(plan);
      try {
        await schedulePost({ text: text.trim(), audience, mood: mood || '', place: place || '', media, publishAt: plan });
        setSched(false);
        setPlan(0);
        showToast(`Scheduled for ${when}, Nepal time.`);
        router.push('/scheduled');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Your post could not be scheduled.');
      } finally {
        setPlacing(false);
      }
      return;
    }
    setPublishKind(kind);
    setError('');
    dismissedRef.current = false;
    setEscapable(false);
    setProgress(PUBLISHING);
    const escapeTimer = window.setTimeout(() => setEscapable(true), 5000);
    try {
      await addPost({
        id: uid(),
        uid: me.id,
        kind,
        text: text.trim(),
        media,
        ts: Date.now(),
        status: 'live',
        audience,
        mood: mood || undefined,
        place: place || undefined
      });
      window.clearTimeout(escapeTimer);
      if (dismissedRef.current) {
        showToast(kind === 'reel' ? 'Reel published.' : 'Post published.');
        return;
      }
      setProgress(PUBLISHED);
      showToast(kind === 'reel' ? 'Reel published.' : 'Post published.');
      router.push('/');
    } catch (err) {
      // A post the server refused keeps its text and attachments on the screen.
      // What the site decided is not a fault in the form, so it arrives as the
      // same dark bar every other answer from the server arrives in.
      window.clearTimeout(escapeTimer);
      setProgress(null);
      showToast(err instanceof Error ? err.message : 'Your post could not be published.');
    }
  };

  if (!me) return null;

  const moodMeta = MOODS.find(m => m.label === mood);

  return (
    <AppShell>
      <div className="create-post-page">
        <header className="create-post-header">
          <button type="button" className="icon-btn" aria-label="Back" onClick={() => goBack(router, '/')}>{IC.back}</button>
          <h1>{kind === 'reel' ? 'Create reel' : 'Create post'}</h1>
          {API_ENABLED && (
            <Link className="create-sched" href="/scheduled" title="Scheduled posts" aria-label="Scheduled posts">
              {IC.calendar}
              {!!queue?.open && <b className="create-sched-n">{queue.open > 9 ? '9+' : queue.open}</b>}
            </Link>
          )}
          <button type="button" className="post-btn-header" onClick={() => void publish(kind)} disabled={!canPost}>{sched ? (plan ? 'Schedule' : 'Pick a time') : 'Post'}</button>
        </header>

        <div className="create-post-body">
          {API_ENABLED && (
            <div className="cp-mode">
              <div className="cp-mode-seg" role="group" aria-label="When to publish">
                <button type="button" className={`cp-mode-opt${sched ? '' : ' on'}`} aria-pressed={!sched} onClick={() => chooseMode(false)}>Post now</button>
                <button type="button" className={`cp-mode-opt${sched ? ' on' : ''}`} aria-pressed={sched} disabled={!slotsLeft && !sched} onClick={() => chooseMode(true)}>Schedule for later</button>
              </div>
              {sched ? (
                <>
                  <ScheduleSteps
                    value={plan}
                    min={soonest}
                    max={farthest}
                    onChange={setPlan}
                    onConfirm={() => void publish(kind)}
                    onCancel={() => chooseMode(false)}
                    busy={busy || placing}
                  />
                  <p className="cp-mode-note"><Link href="/scheduled">Waiting posts</Link></p>
                </>
              ) : (
                <p className="cp-mode-note">
                  {`Goes out as soon as you click Post · ${slotsFree} of ${queue?.ceiling ?? 3} waiting slots free`}
                </p>
              )}
            </div>
          )}
          <div className="create-post-author">
            <Avatar user={me} size={44} />
            <div>
              <b className="create-post-name">{me.name}</b>
              <div className="audience-wrap">
                <button
                  type="button"
                  className="create-audience"
                  aria-expanded={audienceOpen}
                  aria-haspopup="menu"
                  onClick={() => setAudienceOpen(v => !v)}
                >
                  {audience === 'public' ? IC.globe : IC.users}
                  {audience === 'public' ? 'Public' : 'Followers'}
                  {IC.chev}
                </button>
                {audienceOpen && (
                  <div className="audience-menu" role="menu" onClick={e => e.stopPropagation()}>
                    <button type="button" role="menuitemradio" aria-checked={audience === 'public'} className={audience === 'public' ? 'on' : ''} onClick={() => { setAudience('public'); setAudienceOpen(false); }}>
                      {IC.globe}
                      <span><b>Public</b><small>Anyone on Exposing</small></span>
                    </button>
                    <button type="button" role="menuitemradio" aria-checked={audience === 'followers'} className={audience === 'followers' ? 'on' : ''} onClick={() => { setAudience('followers'); setAudienceOpen(false); }}>
                      {IC.users}
                      <span><b>Followers</b><small>Only people who follow you</small></span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          <textarea
            ref={textareaRef}
            className="create-post-textarea"
            placeholder={`What's on your mind, ${me.name.split(' ')[0]}?`}
            value={text}
            onChange={e => setText(e.target.value)}
            maxLength={limits.textChars}
            aria-label="Post caption"
            autoComplete="off"
            autoCorrect="on"
            spellCheck={false}
            name="post-caption"
          />

          {(mood || place) && (
            <div className="create-chips">
              {mood && (
                <span className="create-chip mood">
                  <span>{moodMeta?.emoji || '🙂'}</span> feeling {mood}
                  <button type="button" aria-label="Remove feeling" onClick={() => setMood('')}>{IC.x}</button>
                </span>
              )}
              {place && (
                <span className="create-chip place">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" /></svg>
                  {place}
                  <button type="button" aria-label="Remove location" onClick={() => setPlace('')}>{IC.x}</button>
                </span>
              )}
            </div>
          )}

          <div className={`create-media ${media.length === 1 ? 'single' : ''}`}>
            {media.map((item, i) => (
              <div className="create-media-item" key={`${item.type}-${item.src || item.gen || ''}-${i}`}>
                {item.type === 'video' ? (
                  <>
                    <video src={item.src} muted playsInline preload="metadata" />
                    <span className="create-media-dur">{IC.video}{fmtDur(item.dur || 0)}</span>
                  </>
                ) : (
                  <img src={item.src || item.gen} alt={`Attachment ${i + 1}`} />
                )}
                <button type="button" className="remove-media-btn" aria-label={`Remove attachment ${i + 1}`} onClick={() => removeMedia(i)}>{IC.x}</button>
              </div>
            ))}
            {!atCap && (
              <button type="button" className="create-media-add" disabled={busy} onClick={() => fileRef.current?.click()}>
                <span className="create-media-plus">{IC.plus}</span>
                <span>Photo/video</span>
              </button>
            )}
            {upload && (
              <div className="create-upload" role="status">
                <span className="create-upload-name">{upload.name}</span>
                <span className="create-upload-track"><i style={{ width: `${upload.pct}%` }} /></span>
                <b className="create-upload-pct">{upload.pct}%</b>
              </div>
            )}
          </div>

          <div className="create-addons">
            <div className="create-addons-title">Add to your post</div>

            {!atCap && (
              <button type="button" className="create-addon-row" onClick={() => fileRef.current?.click()} disabled={busy}>
                <span className="addon-bubble green">{IC.img}</span>
                <span className="addon-copy">
                  <b>Photos/videos</b>
                  <small>{media.length ? `${photoCount}/${limits.photoCount} photos · ${videoCount}/${limits.videoCount} videos` : `Up to ${limits.photoCount} photos + ${limits.videoCount} videos`}</small>
                </span>
                <span className="addon-go">{IC.plus}</span>
              </button>
            )}

            <button
              type="button"
              className={`create-addon-row ${panel === 'location' ? 'open' : ''}`}
              aria-expanded={panel === 'location'}
              onClick={() => { setPanel(p => p === 'location' ? null : 'location'); setPlaceDraft(place); }}
            >
              <span className="addon-bubble red">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" /></svg>
              </span>
              <span className="addon-copy">
                <b>Location</b>
                <small>{place || 'Tag a place'}</small>
              </span>
              <span className={`addon-chev ${panel === 'location' ? 'open' : ''}`}>{IC.chev}</span>
            </button>
            <div className={`addon-panel ${panel === 'location' ? 'open' : ''}`}>
              <div className="addon-panel-inner">
                <form
                  className="place-form"
                  autoComplete="off"
                  onSubmit={e => {
                    e.preventDefault();
                    if (placeDraft.trim()) { setPlace(placeDraft.trim()); setPanel(null); }
                  }}
                >
                  <input
                    type="text"
                    name="place-tag"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    placeholder="Search or type a place…"
                    value={placeDraft}
                    maxLength={60}
                    onChange={e => setPlaceDraft(e.target.value)}
                    aria-label="Location"
                  />
                  <button type="submit" disabled={!placeDraft.trim()}>Save</button>
                </form>
                <div className="place-suggestions">
                  {PLACES.filter(p => !placeDraft || p.toLowerCase().includes(placeDraft.toLowerCase())).map(p => (
                    <button type="button" key={p} className={place === p ? 'on' : ''} onClick={() => { setPlace(p); setPanel(null); }}>{p}</button>
                  ))}
                </div>
              </div>
            </div>

            <button
              type="button"
              className={`create-addon-row ${panel === 'feeling' ? 'open' : ''}`}
              aria-expanded={panel === 'feeling'}
              onClick={() => setPanel(p => p === 'feeling' ? null : 'feeling')}
            >
              <span className="addon-bubble amber">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z" /></svg>
              </span>
              <span className="addon-copy">
                <b>Feeling/activity</b>
                <small>{mood ? `${moodMeta?.emoji || '🙂'} feeling ${mood}` : 'How are you feeling?'}</small>
              </span>
              <span className={`addon-chev ${panel === 'feeling' ? 'open' : ''}`}>{IC.chev}</span>
            </button>
            <div className={`addon-panel ${panel === 'feeling' ? 'open' : ''}`}>
              <div className="addon-panel-inner">
                <div className="mood-grid">
                  {MOODS.map(m => (
                    <button type="button" key={m.label} className={mood === m.label ? 'on' : ''} onClick={() => { setMood(m.label); setPanel(null); }}>
                      <span>{m.emoji}</span>{m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {busy && !upload && <p className="create-feedback" role="status">Preparing your attachment…</p>}
          {error && <p className="create-feedback error" role="alert">{error}</p>}
        </div>

        <footer className="create-post-footer">
          <span className={`char-count ${text.length > limits.textChars - 100 ? 'warning' : ''}`}>{text.length}/{limits.textChars}</span>
        </footer>

        <input
          ref={fileRef}
          type="file"
          accept={accept}
          multiple
          hidden
          onChange={e => { void attach(e.target.files); e.target.value = ''; }}
        />

        {progress !== null && createPortal(
          <div className="publish-overlay" role="alertdialog" aria-modal="true" aria-label="Publishing">
            <div className="publish-card">
              <div className="publish-ring">
                <svg viewBox="0 0 80 80" aria-hidden="true">
                  <circle className="publish-ring-track" cx="40" cy="40" r="34" />
                  <circle className="publish-ring-fill" cx="40" cy="40" r="34" strokeDasharray={2 * Math.PI * 34} strokeDashoffset={2 * Math.PI * 34 * (1 - progress / 100)} />
                </svg>
                <span className="publish-pct">{progress}%</span>
              </div>
              <b>Publishing your {publishKind === 'reel' ? 'reel' : 'post'}…</b>
              <small>{progress < 100 ? 'Sending to your feed' : 'Published'}</small>
              {escapable && progress < PUBLISHED && (
                <button
                  type="button"
                  className="publish-dismiss"
                  onClick={() => { dismissedRef.current = true; setProgress(null); }}
                >
                  Keep editing, your draft stays here
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
      </div>
    </AppShell>
  );
}