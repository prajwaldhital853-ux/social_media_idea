'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Media, Post } from '@/lib/types';
import { useApp, PromoConfig } from '@/lib/AppContext';
import { uid, videoMeta } from '@/lib/utils';
import { imageFromFile } from '@/lib/mediaFile';
import { uploadFile, Progress } from '@/lib/upload';
import { API_ENABLED } from '@/lib/api';
import { IC } from '@/lib/icons';
import {
  farthestMs, fetchQueue, schedulePost, soonestMs, whenLabel,
} from '@/lib/schedule';
import Avatar from './Avatar';
import BlockedEcho from './BlockedEcho';
import PromoteForm from './PromoteForm';
import ScheduleSteps from './ScheduleSteps';

// The same forty faces the comment box and the thread hand out, so a caption, a
// comment and a message are written with one palette.
const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨', '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺', '😤', '🤯', '😋', '😘', '😜', '🤗'];

function Composer({ original }: { original?: Post }) {
  const { me, t, closeComposer, addPost, updatePost, showToast, requestPromotion, featureLock, db, pendingPromo } = useApp();
  const promoOff = featureLock('promotion');
  // The console's post limits desk decides what one post may hold.
  const limits = db.settings.limits;
  const [stage, setStage] = useState<'choose' | 'post' | 'reel'>(original ? original.kind || 'post' : 'choose');
  const [text, setText] = useState(original?.text || '');
  const [media, setMedia] = useState<Media[]>(original?.media || []);
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState<{ name: string; pct: number } | null>(null);
  const [promote, setPromote] = useState(false);
  const [promoConfig, setPromoConfig] = useState<PromoConfig | null>(null);
  // The composer publishes now unless the reader asks it to wait, so `sched` is the door and
  // `plan` is only ever the minute the three steps actually confirmed.
  const [sched, setSched] = useState(false);
  const [plan, setPlan] = useState(0);
  const [queue, setQueue] = useState<{ open: number; ceiling: number; minLeadMinutes: number; maxDays: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const urls = useRef<string[]>([]);
  const published = useRef(false);
  const alive = useRef(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestClose = () => {
    if (closeTimer.current) return;
    setClosing(true);
    closeTimer.current = setTimeout(closeComposer, 190);
  };

  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  useEffect(() => {
    alive.current = true;
    const overflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      alive.current = false;
      document.body.style.overflow = overflow;
      previousFocus?.focus();
      if (!published.current) urls.current.forEach(url => URL.revokeObjectURL(url));
    };
  }, []);

  useEffect(() => {
    if (stage === 'post') areaRef.current?.focus();
  }, [stage]);

  // The queue is read the moment a composer opens, so a person finds out they have no
  // slot left while they are still writing, not after the caption is finished.
  useEffect(() => {
    if (!API_ENABLED || original) return undefined;
    let live = true;
    void fetchQueue().then(answer => {
      if (live) setQueue({
        open: answer.open, ceiling: answer.ceiling,
        minLeadMinutes: answer.minLeadMinutes, maxDays: answer.maxDays,
      });
    });
    return () => { live = false; };
  }, [original]);

  const minLead = queue?.minLeadMinutes ?? 15;
  const horizon = queue?.maxDays ?? 90;
  const soonest = soonestMs(minLead);
  const farthest = farthestMs(horizon);
  const slotsFree = queue ? Math.max(0, queue.ceiling - queue.open) : 3;
  const slotsLeft = !queue || slotsFree > 0;

  // The window is re-measured the moment the reader asks to wait, because a composer left on
  // screen for an hour has moved its own earliest minute along with it.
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
    // A paid campaign needs a live post to point at, so the two promises cannot share
    // one row.
    setPromote(false);
    setPromoConfig(null);
    setSched(true);
  };

  useEffect(() => {
    if (!emojiOpen) return;
    // Clicking anywhere but the tray or its own button puts it away, as it does in a
    // comment box and a thread.
    const onDown = (event: PointerEvent) => {
      const node = event.target as HTMLElement | null;
      if (node?.closest('.emoji-picker') || node?.closest('.emoji-btn')) return;
      setEmojiOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [emojiOpen]);

  // A face goes in where the caret was, not at the end, and the caret goes back after
  // it. Both buttons eat the press that would otherwise blur the field, which is what
  // keeps a phone's keypad up while a caption is being built.
  const insertEmoji = (em: string) => {
    const el = areaRef.current;
    if (!el) { setText(prev => prev + em); return; }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    setText(text.slice(0, start) + em + text.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + em.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setError('');
    const next = [...media];
    // The bar stops at 99 until the server answers with the URL it stored.
    const send = (file: File): Progress => (sent, total) => {
      if (alive.current) setSending({ name: file.name, pct: total > 0 ? Math.min(99, Math.round((sent / total) * 100)) : 0 });
    };
    try {
      for (const file of Array.from(files)) {
        const video = file.type.startsWith('video/');
        if (!video && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPEG, PNG, WebP photo or a video.');
        if (file.size > (video ? limits.videoMb : limits.photoMb) * 1024 * 1024) throw new Error(video ? `Videos must be under ${limits.videoMb} MB.` : `Photos must be under ${limits.photoMb} MB.`);
        if (video && next.filter(m => m.type === 'video').length >= limits.videoCount) throw new Error(`Up to ${limits.videoCount} videos per post.`);
        if (!video && next.filter(m => m.type === 'image').length >= limits.photoCount) throw new Error(`You can attach up to ${limits.photoCount} photos.`);
        if (video) {
          const src = URL.createObjectURL(file);
          urls.current.push(src);
          const meta = await videoMeta(src);
          if (!Number.isFinite(meta.dur) || meta.dur > limits.videoSeconds) throw new Error(`Choose a video up to ${limits.videoSeconds} seconds long.`);
          next.push(API_ENABLED ? { type: 'video', src: (await uploadFile(file, undefined, send(file))).url, dur: meta.dur, w: meta.w, h: meta.h } : { type: 'video', src, dur: meta.dur, w: meta.w, h: meta.h });
        } else {
          next.push(await imageFromFile(file, send(file)));
        }
      }
      if (alive.current) {
        setMedia(next);
        if (stage === 'choose') setStage('reel');
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'This file could not be opened. Try another file.');
    } finally {
      if (alive.current) {
        setBusy(false);
        setSending(null);
      }
    }
  };

  const canPost = !busy && (text.trim().length > 0 || media.length > 0) && (stage !== 'reel' || media.length > 0)
    && (!promote || !!promoConfig) && (!sched || (plan >= soonest && plan <= farthest));
  const publish = async () => {
    if (!me || !canPost) return;
    // The three steps can sit on screen for a while, and the minute they opened the box
    // with may have gone by meanwhile. Refuse it here rather than send the server a
    // schedule it will answer with an error.
    if (sched && plan && plan < soonest) {
      setError('That minute has already gone by. Pick a later time.');
      setPlan(0);
      return;
    }
    if (!me.emailVerified || (me.susp && (!me.susp.until || me.susp.until > Date.now()))) {
      setError('A verified, active account is needed to post.');
      return;
    }
    setBusy(true);
    try {
      if (plan) {
        // A scheduled post is the same write with a later clock: the media is already
        // uploaded, the server holds the row, and the site publishes it when its minute
        // comes even if this tab, and the phone, are both shut.
        await schedulePost({ text: text.trim(), audience: 'public', media, publishAt: plan });
        published.current = true;
        setBlocked([]);
        setSched(false);
        setPlan(0);
        showToast(`Scheduled for ${whenLabel(plan)}, Nepal time.`);
        requestClose();
        return;
      }
      let id = original?.id || '';
      if (original) {
        await updatePost(id, { text: text.trim(), media, edited: true });
      } else {
        id = (await addPost({ id: uid(), uid: me.id, kind: stage === 'reel' ? 'reel' : 'post', text: text.trim(), media, ts: Date.now(), status: 'live' })).id;
      }
      if (promote && promoConfig && id) await requestPromotion('post', id, promoConfig);
      published.current = true;
      setBlocked([]);
      showToast(original ? 'Post updated.' : stage === 'reel' ? 'Reel posted.' : 'Post published.');
      requestClose();
    } catch (err) {
      const data = (err as { data?: { blocked?: string[] } })?.data;
      if (data?.blocked?.length) setBlocked(data.blocked);
      // What the site decided is not a fault in the form, so it arrives as the
      // same dark bar every other answer from the server arrives in. The draft
      // stays on the screen either way.
      showToast(err instanceof Error ? err.message : 'This post could not be published. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className={`cp-overlay ${closing ? 'closing' : ''}`} onClick={requestClose}>
      <div className={`cp-card ${stage === 'choose' ? 'cp-choose' : ''}`} ref={dialogRef} tabIndex={-1} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="composer-title" onKeyDown={e => {
        if (e.key === 'Escape') {
          // The tray goes away first; a second Escape closes the composer.
          if (emojiOpen) { setEmojiOpen(false); return; }
          requestClose();
        }
        if (e.key !== 'Tab') return;
        const nodes = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not([hidden]), textarea, select');
        if (!nodes?.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }}>
        <div className="cp-head">
          <b id="composer-title">{stage === 'choose' ? 'Create' : original ? 'Edit post' : stage === 'reel' ? 'Create reel' : 'Create post'}</b>
          <button type="button" className="icon-btn cp-close" onClick={requestClose} aria-label="Close composer">{IC.x}</button>
        </div>
        {!me ? <div className="cp-body"><p>Sign in to create a post or reel.</p><Link className="composer-signin" href="/login" onClick={requestClose}>Sign in</Link></div> : <>
          <input ref={fileRef} type="file" aria-label="Attach photos or video" accept="image/jpeg,image/png,image/webp,video/*" multiple hidden onChange={e => { void attach(e.target.files); e.target.value = ''; }} />
          {stage === 'choose' ? <div className="create-options">
            <button type="button" onClick={() => setStage('post')} disabled={busy}>{IC.img}<span><b>Post</b><small>Share a thought or a photo</small></span>{IC.plus}</button>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>{IC.video}<span><b>Reel</b><small>Choose a video or photo</small></span>{IC.plus}</button>
          </div> : <>
            <div className="cp-body">
              {API_ENABLED && !original && (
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
                        onConfirm={() => void publish()}
                        onCancel={() => chooseMode(false)}
                        busy={busy}
                      />
                      <p className="cp-mode-note"><Link href="/scheduled" onClick={requestClose}>Waiting posts</Link></p>
                    </>
                  ) : (
                    <p className="cp-mode-note">
                      {`Goes out as soon as you click Post · ${slotsFree} of ${queue?.ceiling ?? 3} waiting slots free`}
                    </p>
                  )}
                </div>
              )}
              <div className="cp-author"><Avatar user={me} size={40} /><div><b>{me.name}</b><span className="cp-public">{IC.globe} Public</span></div></div>
              <div className="field-echo-wrap">
                <textarea ref={areaRef} className="cp-text" aria-label="Post caption" placeholder={stage === 'reel' ? 'Add a caption…' : 'What would you like to share?'} value={text} maxLength={limits.textChars} onChange={e => setText(e.target.value)} />
                <BlockedEcho text={text} words={blocked} fieldRef={areaRef} fieldClass="cp-text" />
              </div>
              {media.length > 0 && <div className={`cp-media n${media.length}`}>
                {media.map((item, i) => <div key={item.src || i} className="cp-thumb">
                  {item.type === 'video' ? <video src={item.src} controls playsInline preload="metadata" /> : <img src={item.src || item.gen} alt={`Attachment ${i + 1}`} />}
                  <button type="button" aria-label={`Remove attachment ${i + 1}`} onClick={() => setMedia(current => current.filter((_, j) => i !== j))}>{IC.x}</button>
                </div>)}
              </div>}
              {sending && (
                <div className="create-upload" role="status">
                  <span className="create-upload-name">{sending.name}</span>
                  <span className="create-upload-track"><i style={{ width: `${sending.pct}%` }} /></span>
                  <b className="create-upload-pct">{sending.pct}%</b>
                </div>
              )}
              <div className="cp-emoji-row">
                <button type="button" className="cp-attach" disabled={busy} onClick={() => fileRef.current?.click()}>{IC.img} Add photos or video</button>
                <button type="button" className="emoji-btn" aria-label="Emoji" aria-expanded={emojiOpen} onPointerDown={e => e.preventDefault()} onClick={() => { setEmojiOpen(v => !v); areaRef.current?.focus({ preventScroll: true }); }}>{IC.smile}</button>
                {emojiOpen && (
                  <div className="emoji-picker" role="dialog" aria-label="Choose emoji">
                    {EMOJIS.map(em => (
                      <button key={em} type="button" aria-label={`Insert ${em}`} onPointerDown={e => e.preventDefault()} onClick={() => insertEmoji(em)}>{em}</button>
                    ))}
                  </div>
                )}
              </div>
              {!original && !me?.private && <label className={`cp-promote-toggle${promoOff || sched ? ' f-off' : ''}`} {...(promoOff ? promoOff.props : {})}><span>{t('promoteSection')}<small>{promoOff ? promoOff.msg : sched ? 'Not for a scheduled post' : 'Optional · paid with Coins'}</small></span><input type="checkbox" disabled={!!sched} checked={promote} onChange={e => {
                // Ticking the box is where a member finds out the desk is still reading
                // an earlier order, not after the post is already published.
                if (e.target.checked && pendingPromo()) { showToast(t('promoQueueHold')); return; }
                setPromote(e.target.checked);
              }} /></label>}
              {promote && <PromoteForm targetType="post" confirmLabel="Use this promotion" onConfirm={cfg => setPromoConfig(cfg)} />}
              {promote && promoConfig && <small>Promotion selected. It will be requested when you post.</small>}
            </div>
            <div className="cp-foot"><span className="cp-count">{text.length}/{limits.textChars}</span><button type="button" className="cp-publish" disabled={!canPost} onClick={publish}>{sched ? (plan ? 'Schedule post' : 'Pick a time') : original ? 'Save changes' : stage === 'reel' ? 'Post reel' : 'Post'}</button></div>
          </>}
          {busy && !sending && <p className="cp-feedback" role="status">Preparing your attachment…</p>}
          {error && <p className="cp-feedback cp-error" role="alert">{error}</p>}
        </>}
      </div>
    </div>, document.body
  );
}

export default function CreatePostModal() {
  const { composerPostId, db } = useApp();
  if (composerPostId === undefined || typeof document === 'undefined') return null;
  const original = composerPostId ? db.posts.find(p => p.id === composerPostId) : undefined;
  return <Composer key={composerPostId || 'new'} original={original} />;
}
