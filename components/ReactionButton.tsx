'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useApp, type FeatureLock } from '@/lib/AppContext';
import { REACTIONS, compact } from '@/lib/utils';
import { ReactionKind } from '@/lib/types';
import { IC } from '@/lib/icons';
import ReactionIcon from './ReactionIcon';

// What the site counts as a field the phone keeps its keys up for.
const WRITING_FIELD = 'textarea, input:not([type="checkbox"]):not([type="file"]):not([type="radio"]):not([type="range"])';

export default function ReactionButton({ targetType, targetId, small, kinds, extraCount = 0, openOnClick, emptyLabel = '', showMix = false, likeOnly = false, lock = null }: { targetType: 'post' | 'comment' | 'media'; targetId: string; small?: boolean; kinds?: ReactionKind[]; extraCount?: number; openOnClick?: boolean; emptyLabel?: string; showMix?: boolean; likeOnly?: boolean; lock?: FeatureLock | null }) {
  const { me, react, myReaction, reactionCount, reactionMix, t, showToast } = useApp();
  const list = likeOnly ? REACTIONS.filter(r => r.kind === 'like')
    : kinds?.length ? REACTIONS.filter(r => kinds.includes(r.kind)) : REACTIONS;
  const trayWidth = list.length * 53 + 14;
  const router = useRouter();
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const pressing = useRef(false);
  // Whether the tray was raised by a thumb or by a hand on a keyboard, which is how
  // closing knows whose seat to give the focus back to.
  const hand = useRef<'mouse' | 'touch' | 'key'>('mouse');
  // The field that held the seat when the tray opened, which is the field the tray hands
  // it back to. A phone reads a moved seat as a finished visit and takes its keypad down
  // for good, so a reader answering comments with the keys up lost them the moment they
  // touched a face.
  const seat = useRef<HTMLElement | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const mine = myReaction(targetType, targetId);
  const count = reactionCount(targetType, targetId) + extraCount;
  const mix = showMix ? reactionMix(targetType, targetId) : [];
  const [pop, setPop] = useState(false);
  const wasMine = useRef(mine);
  const hover = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const clearHover = () => { if (hover.current) clearTimeout(hover.current); hover.current = null; };
  const clearLeave = () => { if (leave.current) clearTimeout(leave.current); leave.current = null; };
  const release = () => { cancel(); pressing.current = false; };
  // A pointer that merely passes over the button on its way to something else
  // must not raise the tray, and one that steps off the button to reach the
  // tray must not drop it — so both edges wait a beat before deciding.
  const hoverIn = () => { if (likeOnly) return; hand.current = 'mouse'; clearLeave(); if (position || hover.current) return; hover.current = setTimeout(open, 350); };
  const hoverOut = () => {
    clearHover();
    if (!position) return;
    leave.current = setTimeout(() => setPosition(null), 220);
  };
  useEffect(() => {
    if (wasMine.current === mine) return;
    wasMine.current = mine;
    setPop(true);
    const done = setTimeout(() => setPop(false), 280);
    return () => clearTimeout(done);
  }, [mine]);
  useEffect(() => () => { clearHover(); clearLeave(); }, []);
  /**
   * The tray's place, read off the button as it stands now. Returning false is the
   * tray's way of saying the button has no place left to hang one from.
   */
  const place = () => {
    if (!button.current) return false;
    const rect = button.current.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > window.innerHeight) return false;
    const rawTop = rect.top > 100 ? rect.top - 86 : rect.bottom + 8;
    setPosition({ left: Math.max(8, Math.min(rect.left - 8, window.innerWidth - trayWidth - 8)), top: Math.max(8, Math.min(rawTop, window.innerHeight - 88)) });
    return true;
  };
  const open = () => {
    // A like-only control has no tray to raise, on any pointer or key.
    if (!me || likeOnly || !button.current) return;
    if (lock) { showToast(lock.msg); return; }
    // Read the seat before the tray exists: by the time a face is chosen the page has
    // moved under the thumb, and this is the only moment the writer is still holding it.
    const writing = document.activeElement;
    seat.current = writing instanceof HTMLElement && writing !== button.current && writing.matches(WRITING_FIELD)
      ? writing
      : null;
    place();
  };
  const pick = (kind: ReactionKind) => {
    react(targetType, targetId, kind);
    setPosition(null);
    const field = seat.current;
    seat.current = null;
    // The seat goes back to the words in the same gesture that picked the emoji, which is
    // the only moment a phone will hold a keypad up for a field. Only when the reader was
    // writing: nobody asks for a keyboard they never had.
    if (field?.isConnected) { field.focus({ preventScroll: true }); return; }
    // A hand on a keyboard needs its focus back; a thumb that was writing nothing keeps
    // the page exactly where it stands.
    if (hand.current !== 'touch') button.current?.focus();
  };
  useEffect(() => () => cancel(), []);
  useEffect(() => {
    if (!position) return;
    const openedAt = performance.now();
    const outside = (e: PointerEvent) => { if (!picker.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setPosition(null); };
    const close = () => setPosition(null);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); button.current?.focus(); } };
    // Focus scrolls the button into view, and with smooth scrolling that travel
    // is still in flight when a keyboard-opened tray appears — so the first beat
    // of scroll after opening is the app finishing the trip, not the reader
    // leaving it.
    const onScroll = () => { if (performance.now() - openedAt > 320) close(); };
    // The on-screen keypad is a resize as far as the page can tell: it takes the
    // height away and hands it back, while the button under the thumb has not moved
    // an inch. A tray that fell over there could never be reached from the field it
    // is meant to answer, so a height change only asks the tray to move with its
    // button. A width change is the device turning, and then the button really has
    // gone somewhere the tray cannot follow.
    let width = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== width) { width = window.innerWidth; close(); return; }
      if (!place()) close();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', onResize); };
  }, [position]);
  return <div className={`react-wrap ${small ? 'small' : ''}`}>
    <button ref={button} type="button" className={`action-btn reaction-trigger ${mine ? 'reacted' : ''} ${mine === 'like' ? 'is-like' : ''} ${pop ? 'pop' : ''}${lock ? ' f-off' : ''}`} aria-label={likeOnly ? t('like') : (openOnClick ? 'Choose reaction' : t(mine || 'like'))} aria-pressed={!!mine} aria-haspopup={likeOnly ? false : 'dialog'} aria-expanded={!!position} title={likeOnly ? (mine ? 'Tap to remove your like' : 'Tap to like') : (openOnClick ? 'Tap to choose a reaction' : 'Press and hold for reactions')} onPointerEnter={e => { if (e.pointerType === 'mouse') hoverIn(); }} onPointerDown={e => {
      if (likeOnly || e.button !== 0) return;
      hand.current = e.pointerType === 'mouse' ? 'mouse' : 'touch';
      // The press is for the tray, not for the focus. Taking the seat away from the
      // compose field is what puts a keypad down, and a keypad going down moves the
      // whole sheet this button sits in — so a thumb keeps its hold off the focus,
      // while a mouse still gets its ordinary click-through.
      if (e.pointerType !== 'mouse') e.preventDefault();
      cancel(); clearHover(); held.current = false; origin.current = { x: e.clientX, y: e.clientY };
      // A press that began here may end on an emoji the tray offers, and the
      // browser sends that release to the emoji, not here — so the tray needs to
      // know a held press is still in flight.
      pressing.current = true;
      document.addEventListener('pointerup', () => { pressing.current = false; }, { once: true });
      timer.current = setTimeout(() => { held.current = true; open(); }, 400);
    }} onPointerMove={e => {
      // A thumb is never still: it drifts a centimetre across the glass inside the
      // 400ms a hold needs, and a travel limit cut to the mouse's tolerance threw every
      // hold away before the tray could rise. A scroll still leaves, many times over.
      const give = e.pointerType === 'mouse' ? 10 : 26;
      if (Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > give) cancel();
    }} onPointerUp={release} onPointerCancel={() => {
      // A cancel the browser starts under a thumb — the sheet jumping as the keys
      // shift — is not a reader letting go, so a hold already under way gets to
      // finish. Travel still gives it up, and a mouse's cancel answers for itself.
      if (hand.current === 'touch') { pressing.current = false; return; }
      release();
    }} onPointerLeave={e => { cancel(); if (e.pointerType === 'mouse') hoverOut(); }} onContextMenu={e => { e.preventDefault(); if (likeOnly) return; hand.current = 'mouse'; cancel(); held.current = true; open(); }} onKeyDown={e => { if (e.key === 'ArrowUp') { e.preventDefault(); hand.current = 'key'; open(); } }} onClick={e => {
      e.preventDefault(); e.stopPropagation();
      if (held.current) { held.current = false; return; }
      if (!me) { router.push('/login'); return; }
      // One tap, one like. A reaction left over from when comments offered the tray
      // is answered with a like rather than removed, so the first tap always means
      // the same thing to the person tapping it.
      if (likeOnly) { react(targetType, targetId, 'like'); return; }
      if (openOnClick) { if (position) setPosition(null); else open(); return; }
      react(targetType, targetId, mine || list[0].kind); setPosition(null);
    }} {...(lock ? lock.props : {})}>
      {showMix && mix.length ? <span className="reaction-mix">{mix.slice(0, 3).map(m => <ReactionIcon key={m.kind} kind={m.kind} />)}</span> : mine && mine !== 'like' && !likeOnly ? <ReactionIcon kind={mine} /> : IC.thumb}
      <span>{count > 0 ? compact(count) : emptyLabel}</span>
    </button>
    {position && createPortal(<div ref={picker} className="reaction-tray" role="dialog" aria-label="Choose reaction" style={{ ...position, width: trayWidth }} onPointerEnter={clearLeave} onPointerLeave={hoverOut} onPointerDown={e => { if (e.pointerType !== 'mouse') e.preventDefault(); }} onClick={e => e.stopPropagation()}>
      {list.map((r, index) => <button key={r.kind} type="button" aria-label={t(r.kind)} aria-pressed={mine === r.kind} style={{ animationDelay: `${index * 35}ms` }} onPointerDown={e => e.preventDefault()} onPointerUp={e => { if (!pressing.current) return; e.preventDefault(); e.stopPropagation(); pressing.current = false; pick(r.kind); }} onClick={() => pick(r.kind)}><ReactionIcon kind={r.kind}/><span>{t(r.kind)}</span></button>)}
    </div>, document.body)}
  </div>;
}
