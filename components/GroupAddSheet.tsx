'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Avatar from '@/components/Avatar';
import VerifiedBadge from '@/components/VerifiedBadge';
import { useApp } from '@/lib/AppContext';
import { useList, usersFragment } from '@/lib/lists';
import { closeLayerWithoutBack, useBackClose } from '@/lib/useBackClose';
import { User } from '@/lib/types';
import { IC } from '@/lib/icons';

const ROSTER = 24;

/**
 * The admin's door back into the roster: the same searchable crowd the composer
 * shows, with the faces already inside taken out of it.
 *
 * It is a sheet of its own rather than a reuse of the new-chat picker because that
 * one answers off the cache this seat happens to be holding, and an admin looking
 * for a particular person is looking for somebody they have not spoken to yet.
 */
export default function GroupAddSheet({
  roomId, exclude, onClose,
}: { roomId: string; exclude: string[]; onClose: () => void }) {
  const { db, me, t, serverMode, groupAdd, showToast } = useApp();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useBackClose(true, onClose);

  const needle = q.trim().toLowerCase();
  const suggested = useList(
    'group-add-suggested', { path: '/users/suggested/', frag: usersFragment }, { limit: ROSTER },
    serverMode && !needle,
  );
  const searched = useList(
    'group-add-search', { path: '/users/', frag: usersFragment }, { q: needle, limit: ROSTER },
    serverMode && !!needle,
  );
  const list = needle ? searched : suggested;

  const rows = useMemo<User[]>(() => {
    const gone = new Set([...exclude, me?.id || '']);
    const offline = () => db.users
      .filter(u => !gone.has(u.id) && !u.susp)
      .filter(u => !needle || u.name.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!serverMode) return offline();
    const fromIds = list.ids
      .map(id => db.users.find(u => u.id === id))
      .filter((u): u is User => !!u && !gone.has(u.id) && !u.susp);
    return fromIds.length ? fromIds : offline();
  }, [db.users, exclude, me?.id, needle, serverMode, list.ids]);

  const chosen = useMemo(
    () => picked.map(id => db.users.find(u => u.id === id)).filter((u): u is User => !!u),
    [db.users, picked],
  );

  const toggle = (id: string) =>
    setPicked(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]));

  const add = async () => {
    if (busy) return;
    setBusy(true);
    const done = await groupAdd(roomId, picked);
    setBusy(false);
    if (!done) return;
    closeLayerWithoutBack();
    onClose();
    showToast(t('groupAddedOk'));
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="modal-overlay" data-stays-open onClick={onClose}>
      <div className="modal-content people-modal group-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('addPeople')}>
        <div className="modal-header">
          <b>{t('addPeople')}</b>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('close')}>{IC.x}</button>
        </div>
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
              className="group-go"
              disabled={picked.length === 0 || busy}
              onClick={() => void add()}
            >
              {busy ? t('loading') : t('addPeople')}
            </button>
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
