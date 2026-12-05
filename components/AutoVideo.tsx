'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface AutoVideoProps {
  src: string;
  dur?: number;
  /** Width over height as the upload recorded it, so the box is right before metadata lands. */
  ratio?: number;
  active?: boolean;
  observe?: boolean;
  loop?: boolean;
  seek?: boolean;
  cover?: boolean;
  preload?: 'metadata' | 'auto' | 'none';
  onOpen?: () => void;
  /** Playback speed. Absent means 1x, and a change lands on the running clip. */
  rate?: number;
  /** A hold on the surface, used for the reel menu. Suppresses the play toggle. */
  onLongPress?: () => void;
  /** True while the decoder has run dry, so the page can cover it with a skeleton. */
  onBuffering?: (waiting: boolean) => void;
  /**
   * Join the page's one sound choice instead of keeping a choice of this clip's own.
   * The feed sets it: the reader turns the site's sound on or off once and every clip
   * they scroll into follows. The reel shelf leaves it off, because a reel is watched
   * with sound unless the reader says otherwise.
   */
  shared?: boolean;
}

/**
 * The feed's shared sound. One boolean for every clip on the page, with the tiles
 * themselves as listeners, so a card mounted two screens down takes the choice the
 * reader already made rather than starting quiet again behind them.
 */
const soundRoom = new Set<(muted: boolean) => void>();
let feedQuiet = true;
/** How many clips answer to that one choice, so its last exit can undo it. */
let sharedClips = 0;

function setFeedQuiet(next: boolean): void {
  if (feedQuiet === next) return;
  feedQuiet = next;
  soundRoom.forEach(fn => fn(next));
}

/**
 * The clips this page is running. A clip that starts is every *audible* clip's cue to
 * stop, and a clip that leaves stops on its own way out: a browser keeps a `<video>`
 * sounding after the page that held it is gone, until the collector happens to arrive,
 * which is what makes a reel follow the reader onto the home feed. Quiet clips are left
 * alone because two cards running side by side on the feed is the design there.
 */
const voices = new Set<HTMLVideoElement>();

function hushExcept(keep: HTMLVideoElement): void {
  voices.forEach(other => {
    if (other !== keep && !other.muted && !other.paused) other.pause();
  });
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

const PLAY_SVG = <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5L8 5.5z" /></svg>;
const PAUSE_SVG = <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" /></svg>;
const SOUND_SVG = <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm11.5 3c0-1.77-1-3.29-2.5-4.03v8.06c1.5-.74 2.5-2.26 2.5-4.03zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" /></svg>;
const MUTED_SVG = <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4zm12.5 3l2.1-2.1 1.4 1.4L18 13.4l2 2-1.4 1.4-2.1-2.1-2.1 2.1-1.4-1.4 2.1-2-2.1-2.1 1.4-1.4 2.1 2.1z" /></svg>;

export default function AutoVideo({ src, dur, ratio, active = true, observe = false, loop = false, seek = false, cover = false, preload = 'metadata', onOpen, rate, onLongPress, onBuffering, shared = false }: AutoVideoProps) {
  const video = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(shared ? feedQuiet : false);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(dur || 0);
  const [inView, setInView] = useState(!observe);
  const [flash, setFlash] = useState<'play' | 'pause' | null>(null);
  const [badge, setBadge] = useState<{ dir: 'left' | 'right'; id: number } | null>(null);
  const [needGesture, setNeedGesture] = useState(false);
  /** Whether the clip has painted a frame yet, which is what the waiting ring stands on. */
  const [framed, setFramed] = useState(false);
  const [shape, setShape] = useState<{ fit: 'wide' | 'tall'; ratio: number } | null>(null);
  const mutedRef = useRef(shared ? feedQuiet : false);
  const userPaused = useRef(false);
  const wantPlay = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ t: number; zone: 'left' | 'right' } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const badgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  // The shape the clip turned out to be: its own ratio, and whether that ratio is
  // wider than the box it sits in. Only the clip's metadata knows the first half,
  // and only the laid-out box knows the second. A clip wider than its box keeps
  // its whole picture; a clip taller than it fills the box and loses the edges.
  const measure = useCallback(() => {
    const el = video.current;
    const box = wrap.current;
    if (!el) return;
    const vw = el.videoWidth;
    const vh = el.videoHeight;
    if (!vw || !vh) return;
    const ratio = vw / vh;
    const bw = box ? box.clientWidth : 0;
    const bh = box ? box.clientHeight : 0;
    setShape({ fit: bw && bh && ratio < bw / bh ? 'wide' : 'tall', ratio });
  }, []);

  const attemptPlay = useCallback(() => {
    const el = video.current;
    if (!el) return;
    hushExcept(el);
    el.muted = mutedRef.current;
    void el.play().catch((err: unknown) => {
      const name = (err as DOMException | undefined)?.name;
      // A play() interrupted by pause() or a src swap must not trip the muted fallback.
      if (name === 'AbortError' || name === 'NotSupportedError') return;
      if (!mutedRef.current) {
        mutedRef.current = true;
        el.muted = true;
        setMuted(true);
        setNeedGesture(true);
        void el.play().catch(() => setPlaying(false));
      } else {
        setPlaying(false);
      }
    });
  }, []);

  // The shelf only ever has one clip being heard, and none that outlives its own page.
  useEffect(() => {
    const el = video.current;
    if (!el) return undefined;
    voices.add(el);
    return () => {
      voices.delete(el);
      el.pause();
      // Pausing alone leaves the stream open and the decoder warm; dropping the source
      // is what actually ends a clip the reader has walked away from. Only once the node
      // is off the page: an element handed straight back in the same commit (the dev-mode
      // double invoke) would otherwise come home with no picture to load.
      if (!el.isConnected) {
        el.removeAttribute('src');
        el.load();
      }
    };
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    wantPlay.current = active && inView && !userPaused.current;
    if (wantPlay.current) attemptPlay();
    else el.pause();
  }, [active, inView, src, attemptPlay]);

  useEffect(() => {
    if (!needGesture) return;
    const unmute = () => {
      setNeedGesture(false);
      mutedRef.current = false;
      setMuted(false);
      const el = video.current;
      if (el) { el.muted = false; void el.play().catch(() => {}); }
    };
    window.addEventListener('pointerdown', unmute, { once: true });
    window.addEventListener('keydown', unmute, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unmute);
      window.removeEventListener('keydown', unmute);
    };
  }, [needGesture]);

  /**
   * The page's sound is one choice. A card the reader turns on makes every clip they
   * scroll into loud, and a card they mute quiets the whole feed, so the tiles listen
   * to one another rather than each keeping a setting nobody asked for twice.
   */
  useEffect(() => {
    if (!shared) return undefined;
    const follow = (quiet: boolean) => {
      mutedRef.current = quiet;
      setMuted(quiet);
      setNeedGesture(false);
      const el = video.current;
      if (el) el.muted = quiet;
      if (!quiet && wantPlay.current) attemptPlay();
    };
    soundRoom.add(follow);
    return () => { soundRoom.delete(follow); };
  }, [shared, attemptPlay]);

  /**
   * The feed's sound is a choice made while standing in the feed. A reader who turned it
   * on, walked to their messages and came back did not ask for it again, so the room
   * returns to quiet the moment its last clip leaves and the next one starts the way the
   * first one did. A clip that keeps its own choice is not counted, because it is not the
   * room's to reset.
   */
  useEffect(() => {
    if (!shared) return undefined;
    sharedClips += 1;
    return () => {
      sharedClips -= 1;
      if (sharedClips > 0) return;
      sharedClips = 0;
      setFeedQuiet(true);
    };
  }, [shared]);

  /**
   * A tab nobody is looking at is a clip nobody is watching, and the browser keeps both
   * running: the reader goes to another page and the reel they left speaks from it, then
   * comes back to a slide that has run on past the one on the screen. So the clip stops on
   * the way out and is asked again on the way in. What it wanted is left alone, which is
   * what keeps it the same clip at the second it was left rather than a restarted one, and
   * a pause the reader made themselves is not undone.
   */
  useEffect(() => {
    const onVisibility = () => {
      const el = video.current;
      if (!el) return;
      if (document.visibilityState === 'hidden') el.pause();
      else if (wantPlay.current) attemptPlay();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [attemptPlay]);

  /**
   * A clip the page wants and does not have gets asked again. The first ask can be refused
   * by a decoder that has not finished the load, a network that stalled before the first
   * frame, or a hush that landed between the ask and the answer, and nothing else ever asks
   * a second time: the card sits on its poster for the rest of the visit, which is what
   * reads as a video that never started. A deliberate pause is not re-asked. Nor is a tab
   * that is not on screen, whose pause above is the page's own ask.
   */
  useEffect(() => {
    if (!active || !inView) return undefined;
    const id = setInterval(() => {
      if (document.hidden) return;
      const el = video.current;
      if (!el || !wantPlay.current || el.ended || !el.paused) return;
      attemptPlay();
    }, 900);
    return () => clearInterval(id);
  }, [active, inView, attemptPlay]);

  useEffect(() => {
    if (!observe) return;
    const el = wrap.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      entries => setInView(entries[0].isIntersecting && entries[0].intersectionRatio >= 0.55),
      { threshold: [0, 0.55, 1] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [observe]);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    setFramed(el.readyState >= 2);
    const onTime = () => setCurrent(el.currentTime);
    const onMeta = () => { setTotal(el.duration || dur || 0); measure(); };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnd = () => setPlaying(false);
    const onReady = () => { setFramed(true); if (wantPlay.current && el.paused) attemptPlay(); };
    const onWaiting = () => onBuffering?.(true);
    const onResumed = () => onBuffering?.(false);
    // A clip the server no longer has never paints, and a ring that spins over a dead
    // frame for ever claims work that is not happening.
    const onDied = () => setFramed(true);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('loadeddata', onReady);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('ended', onEnd);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('playing', onResumed);
    el.addEventListener('canplay', onResumed);
    el.addEventListener('error', onDied);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('loadeddata', onReady);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('ended', onEnd);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('playing', onResumed);
      el.removeEventListener('canplay', onResumed);
      el.removeEventListener('error', onDied);
    };
  }, [src, dur, attemptPlay, onBuffering, measure]);

  // A phone that turns over changes the box under the same clip, so the answer to
  // "crop it or show it whole" has to be taken again.
  useEffect(() => {
    if (shape === null) return;
    const onResize = () => measure();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [shape, measure]);

  // A rate chosen on one reel is the shelf's rate, so it has to land on a clip
  // that is already running rather than only on the next one to start.
  useEffect(() => {
    const el = video.current;
    if (el) el.playbackRate = rate || 1;
  }, [rate, src]);

  useEffect(() => () => {
    if (tapTimer.current) clearTimeout(tapTimer.current);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
    if (holdTimer.current) clearTimeout(holdTimer.current);
  }, []);

  const showFlash = (kind: 'play' | 'pause') => {
    setFlash(kind);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 620);
  };

  const togglePlay = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) {
      userPaused.current = false;
      wantPlay.current = true;
      attemptPlay();
      showFlash('play');
    } else {
      userPaused.current = true;
      wantPlay.current = false;
      el.pause();
      showFlash('pause');
    }
  };

  const doSeek = (zone: 'left' | 'right') => {
    const el = video.current;
    if (!el) return;
    const span = el.duration || total || 0;
    el.currentTime = Math.max(0, Math.min(span, el.currentTime + (zone === 'left' ? -10 : 10)));
    setCurrent(el.currentTime);
    setBadge({ dir: zone, id: Date.now() });
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
    badgeTimer.current = setTimeout(() => setBadge(null), 760);
  };

  const onTap = (e: React.MouseEvent) => {
    // A hold opened the menu; the click that follows it is not a play toggle.
    if (held.current) return;
    if (onOpen) { onOpen(); return; }
    if (!seek) { togglePlay(); return; }
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const zone: 'left' | 'right' = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right';
    const now = Date.now();
    if (lastTap.current && now - lastTap.current.t < 320 && lastTap.current.zone === zone) {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      lastTap.current = null;
      doSeek(zone);
    } else {
      lastTap.current = { t: now, zone };
      if (tapTimer.current) clearTimeout(tapTimer.current);
      tapTimer.current = setTimeout(() => { lastTap.current = null; togglePlay(); }, 280);
    }
  };

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = video.current;
    if (!el) return;
    // A feed card speaks for the whole feed; the shelf's slide speaks only for itself.
    if (shared) { setFeedQuiet(!mutedRef.current); return; }
    mutedRef.current = !mutedRef.current;
    el.muted = mutedRef.current;
    setMuted(mutedRef.current);
    setNeedGesture(false);
  };

  const scrub = (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = video.current;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (!el || !rect.width) return;
    const span = el.duration || total || 0;
    el.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * span;
    setCurrent(el.currentTime);
  };

  const progress = total > 0 ? Math.min(100, (current / total) * 100) : 0;
  // The payload's stored shape stands in until the clip's own metadata replaces it.
  const shownRatio = shape ? shape.ratio : ratio;

  return (
    <div
      className={`auto-video ${cover ? 'cover' : ''} ${shape ? shape.fit : ''}`}
      style={shownRatio ? ({ ['--av-ratio']: String(shownRatio) } as React.CSSProperties) : undefined}
      ref={wrap}
      onClick={onTap}
      onPointerDown={e => {
        held.current = false;
        if (holdTimer.current) clearTimeout(holdTimer.current);
        if (e.button !== 0 || !onLongPress) return;
        const origin = { x: e.clientX, y: e.clientY };
        holdTimer.current = setTimeout(() => { held.current = true; onLongPress(); }, 500);
        const drag = (ev: PointerEvent) => {
          if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) > 12) {
            if (holdTimer.current) clearTimeout(holdTimer.current);
            holdTimer.current = null;
            window.removeEventListener('pointermove', drag);
          }
        };
        window.addEventListener('pointermove', drag);
        window.addEventListener('pointerup', () => window.removeEventListener('pointermove', drag), { once: true });
      }}
      onPointerUp={() => { if (holdTimer.current) clearTimeout(holdTimer.current); holdTimer.current = null; }}
      onPointerCancel={() => { if (holdTimer.current) clearTimeout(holdTimer.current); holdTimer.current = null; }}
    >
      <video ref={video} src={src} playsInline loop={loop} preload={preload} muted={muted} />
      {flash && <span className={`av-flash ${flash}`} aria-hidden="true">{flash === 'play' ? PLAY_SVG : PAUSE_SVG}</span>}
      {badge && (
        <span className={`av-seek ${badge.dir}`} key={badge.id} aria-hidden="true">
          {badge.dir === 'left'
            ? <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M11 12l8.5-6v12L11 12zm-7 0l8.5-6v12L4 12z" /></svg>
            : <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M4 6l8.5 6L4 18V6zm9.5 6L22 6v12l-8.5-6z" /></svg>}
          <b>10s</b>
        </span>
      )}
      {!framed && <span className="av-wait" aria-hidden="true" />}
      {!playing && framed && (
        <button type="button" className="video-play" aria-label="Play video" onClick={e => { e.stopPropagation(); if (onOpen) onOpen(); else togglePlay(); }}>
          {PLAY_SVG}
        </button>
      )}
      <div className="video-hud" onClick={e => e.stopPropagation()}>
        <span className="video-duration">{formatTime(current)} / {formatTime(total)}</span>
        <button type="button" className="video-mute" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} aria-pressed={muted}>
          {muted ? MUTED_SVG : SOUND_SVG}
        </button>
      </div>
      <div className="video-progress" onClick={scrub} aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}