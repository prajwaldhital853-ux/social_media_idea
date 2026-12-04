'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Avatar from '@/components/Avatar';
import VerifiedBadge from '@/components/VerifiedBadge';
import { useApp } from '@/lib/AppContext';
import { useBackClose } from '@/lib/useBackClose';
import { User } from '@/lib/types';
import { IC } from '@/lib/icons';

/**
 * The hand-over sheet: one name picked out of the crowd, then one question asked
 * before the room changes hands. Only one person can be chosen, because a room
 * with two admins is a room where nobody knows who to ask.
 */
export default function GroupTransferSheet({
  members, busy, onPick, onClose,
}: { members: User[]; busy?: boolean; onPick: (user: User) => void; onClose: () => void }) {
  const { me, t } = useApp();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<User | null>(null);
  useBackClose(true, onClose);

  const needle = q.trim().toLowerCase();
  // The admin asking is never a candidate: handing the room to yourself would be a
  // question with no answer.
  const crowd = useMemo(() => members
    .filter(u => u.id !== me?.id)
    .filter(u => !needle || u.name.toLowerCase().includes(needle) || u.username.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name)), [members, me?.id, needle]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="modal-overlay" data-stays-open onClick={onClose}>
      <div className="modal-content people-modal group-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={t('transferAdmin')}>
        <div className="modal-header">
          <b>{t('transferAdmin')}</b>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('close')}>{IC.x}</button>
        </div>
        <div className="people-search">
          {IC.search}
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={t('searchMembers')}
            aria-label={t('searchMembers')}
          />
        </div>
        <p className="group-hint">{t('transferPickOne')}</p>
        <div className="people-list">
          {crowd.length === 0 ? (
            <p className="feed-empty">{t('noUser')}</p>
          ) : crowd.map(u => (
            <button
              type="button"
              key={u.id}
              className={`people-row people-pick ${picked?.id === u.id ? 'on' : ''}`}
              onMouseDown={e => e.preventDefault()}
              onClick={() => setPicked(u)}
              aria-pressed={picked?.id === u.id}
            >
              <Avatar user={u} size={44} />
              <span className="people-meta">
                <b>{u.name}{u.verified && <VerifiedBadge />}</b>
                <small>@{u.username}</small>
              </span>
              <span className="group-tick" aria-hidden="true">{picked?.id === u.id ? IC.check : ''}</span>
            </button>
          ))}
        </div>
        <footer className="group-bar">
          <span className="group-chosen">
            {picked
              ? <span className="group-chip"><Avatar user={picked} size={26} /><em>{picked.name}</em></span>
              : <small className="group-chosen-empty">{t('transferPickOne')}</small>}
          </span>
          <span className="group-bar-right">
            <button
              type="button"
              className="group-go"
              disabled={!picked || busy}
              onClick={() => { if (picked) onPick(picked); }}
            >
              {busy ? t('loading') : t('transferTo')}
            </button>
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
