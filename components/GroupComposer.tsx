'use client';

import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import Avatar from '@/components/Avatar';
import { GroupAvatar } from '@/components/ConversationRow';
import VerifiedBadge from '@/components/VerifiedBadge';
import { useApp } from '@/lib/AppContext';
import { profileImage } from '@/lib/mediaFile';
import { useList, usersFragment } from '@/lib/lists';
import { closeLayerWithoutBack, useBackClose } from '@/lib/useBackClose';
import { Group, User } from '@/lib/types';
import { IC } from '@/lib/icons';

interface GroupComposerProps {
  onClose: () => void;
  onCreated?: (group: Group) => void;
}

const ROSTER = 24;
/** The ceiling the server answers with, so the field is stopped where the room is. */
const NAME_LIMIT = 60;
/** The frame a room's face is shown in, everywhere from its row to its header. */
const FACE_EDGE = 320;

/**
 * The crowd half of the new-chat section: one sheet that asks who belongs in a
 * room, then what the room is called. It opens from the same pencil as a
 * one-to-one message because that is where a reader is already thinking about
 * people, and it keeps the picked faces visible at the foot of the screen so
 * the count and the names stay honest while the list scrolls underneath.
 */
export default function GroupComposer({ onClose, onCreated }: GroupComposerProps) {
  const router = useRouter();
  const { db, me, t, serverMode, createGroup, showToast } = useApp();
  const [step, setStep] = useState<'pick' | 'name'>('pick');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [face, setFace] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useBackClose(true, onClose);

  const needle = q.trim().toLowerCase();
  // Suggested people until the field is typed into; past that, the whole roster
  // is searchable, so a friend the band never offers is still reachable.
  const suggested = useList(
    'group-suggested', { path: '/users/suggested/', frag: usersFragment }, { limit: ROSTER },
    serverMode && !needle,
  );
  const searched = useList(
    'group-search', { path: '/users/', frag: usersFragment }, { q: needle, limit: ROSTER },
    serverMode && !!needle,
  );
  const list = needle ? searched : suggested;

  const rows = useMemo<User[]>(() => {
    const self = me?.id;
    const offline = () => db.users
      .filter(u => u.id !== self && !u.susp)
      .filter(u => !needle || u.name.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!serverMode) return offline();
    const fromIds = list.ids
      .map(id => db.users.find(u => u.id === id))
      .filter((u): u is User => !!u && u.id !== self && !u.susp);
    // A search that came back with rows but no cards yet (the cache had not seen
    // them) would read as an empty list for a frame; the cache is the fallback.
    return fromIds.length ? fromIds : offline();
  }, [db.users, me?.id, needle, serverMode, list.ids]);

  const chosen = useMemo(
    () => picked.map(id => db.users.find(u => u.id === id)).filter((u): u is User => !!u),
    [db.users, picked],
  );

  const toggle = (id: string) =>
    setPicked(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]));

  /**
   * The room's face, shrunk on the way out. `profileImage` is what the site's own
   * profile picture runs through: the photo is stepped down to the frame it is ever
   * shown in and re-encoded once, rather than scaled up from a thumbnail, so a picture
   * that fits the edge already is uploaded as it arrived.
   */
  const pickPhoto = async (file?: File | null) => {
    if (!file) return;
    setPhotoBusy(true);
    try {
      setFace(await profileImage(file, FACE_EDGE));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('groupPhotoFailed'));
    } finally {
      setPhotoBusy(false);
      // The same file chosen twice is still a change the reader asked for, and an
      // input that keeps its value answers a second pick with no event at all.
      if (box.current) box.current.value = '';
    }
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    const group = await createGroup(name, picked, undefined, face);
    setBusy(false);
    if (!group) return;
    onCreated?.(group);
    // The room's own thread is where a new group belongs; the sheet that made it
    // has nothing left to show, and backing out of it would land on the inbox it
    // was opened from, so the layer is spent rather than left for the browser.
    closeLayerWithoutBack();
    onClose();
    showToast(t('groupCreated'));
    router.push(`/messages/g/${group.id}`);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="modal-overlay" data-stays-open onClick={onClose}>
      <div className="modal-content people-modal group-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('createGroup')}>
        <div className="modal-header">
          {step === 'name' && (
            <button type="button" className="icon-btn group-back" onClick={() => setStep('pick')} aria-label={t('back')}>
              {IC.back}
            </button>
          )}
          <b>{step === 'pick' ? t('createGroup') : t('groupName')}</b>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('close')}>{IC.x}</button>
        </div>

        {step === 'pick' ? (
          <>
            <div className="people-search">
              {IC.search}
              <input
                autoFocus
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder={t('searchPeople')}
                aria-label={t('searchPeople')}
              />
            </div>
            <p className="group-hint">{t('groupPickHint')}</p>
            <div className="people-list">
              {rows.length === 0 ? (
                list.loading
                  ? [0, 1, 2].map(i => (
                    <div className="people-skeleton" key={i} aria-hidden="true">
                      <span className="sk-avatar" /><span className="sk-lines"><i /><i /></span>
                    </div>
                  ))
                  : <p className="feed-empty">{t('noUser')}</p>
              ) : rows.map(u => (
                <button
                  type="button"
                  key={u.id}
                  className={`people-row people-pick ${picked.includes(u.id) ? 'on' : ''}`}
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => toggle(u.id)}
                  aria-pressed={picked.includes(u.id)}
                >
                  <Avatar user={u} size={44} />
                  <span className="people-meta">
                    <b>{u.name}{u.verified && <VerifiedBadge />}</b>
                    <small>@{u.username}</small>
                  </span>
                  <span className="group-tick" aria-hidden="true">{picked.includes(u.id) ? IC.check : ''}</span>
                </button>
              ))}
              {list.hasMore && (
                <button type="button" className="group-more" onClick={() => void list.loadMore()} disabled={list.loading}>
                  {list.loading ? t('loading') : t('seeMore')}
                </button>
              )}
            </div>
            <footer className="group-bar">
              <span className="group-chosen">
                {chosen.length === 0
                  ? <small className="group-chosen-empty">{t('groupPickHint')}</small>
                  : chosen.map(u => <span className="group-chip" key={u.id}><Avatar user={u} size={26} /><em>{u.name}</em></span>)}
              </span>
              <span className="group-bar-right">
                <b className="group-count">
                  {picked.length} {picked.length === 1 ? t('groupOneSelected') : t('groupSelected')}
                </b>
                <button
                  type="button"
                  className="group-go group-next"
                  disabled={picked.length === 0}
                  onClick={() => setStep('name')}
                >
                  {t('next')}
                </button>
              </span>
            </footer>
          </>
        ) : (
          <>
            <div className="group-pp">
              <input
                ref={box}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={e => void pickPhoto(e.target.files?.[0])}
              />
              <button
                type="button"
                className="group-pp-disc"
                onClick={() => box.current?.click()}
                aria-label={face ? t('groupPhotoChange') : t('groupPhotoAdd')}
              >
                <GroupAvatar group={{ id: 'draft', name, avatar: face, faces: chosen }} size={62} />
                <span className="group-pp-cam" aria-hidden="true">{photoBusy ? '' : IC.camera}</span>
              </button>
              <span className="group-pp-copy">
                <b>{t('groupPhoto')}</b>
                <small>{photoBusy ? t('groupPhotoBusy') : t('groupPhotoHint')}</small>
              </span>
              {!!face && !photoBusy && (
                <button type="button" className="group-pp-clear" onClick={() => setFace('')}>
                  {t('groupPhotoRemove')}
                </button>
              )}
            </div>
            <div className="people-search">
              <input
                autoFocus
                value={name}
                maxLength={NAME_LIMIT}
                onChange={e => setName(e.target.value)}
                placeholder={t('groupName')}
                aria-label={t('groupName')}
              />
            </div>
            <p className="group-hint">{t('groupNameHint')}</p>
            <div className="people-list">
              <h3 className="group-section-label">{t('members')} ({chosen.length})</h3>
              {chosen.map(u => (
                <div className="people-row group-member-row" key={u.id}>
                  <Avatar user={u} size={44} />
                  <span className="people-meta">
                    <b>{u.name}{u.verified && <VerifiedBadge />}</b>
                    <small>@{u.username}</small>
                  </span>
                  <button type="button" className="icon-btn group-drop" onClick={() => toggle(u.id)} aria-label={t('remove')}>
                    {IC.x}
                  </button>
                </div>
              ))}
            </div>
            <footer className="group-bar">
              <span className="group-chosen">
                <small className="group-chosen-empty">{t('groupPickHint')}</small>
              </span>
              <span className="group-bar-right">
                <button type="button" className="group-go" disabled={busy || !name.trim()} onClick={() => void create()}>
                  {busy ? t('loading') : t('groupCreate')}
                </button>
              </span>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
