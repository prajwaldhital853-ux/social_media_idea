'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import Avatar from '@/components/Avatar';
import VerifiedBadge from '@/components/VerifiedBadge';
import { GroupAvatar } from '@/components/ConversationRow';
import GroupAddSheet from '@/components/GroupAddSheet';
import GroupTransferSheet from '@/components/GroupTransferSheet';
import { useApp } from '@/lib/AppContext';
import { IC } from '@/lib/icons';

/**
 * The room's own page: who runs it, who is inside, and the doors that change it.
 *
 * A pair's info lives on the profile, so this route only exists for a crowd. The
 * admin is the only one handed the add/remove/hand-over controls, and the member
 * is handed one door of their own — walking out — because the rest of the crowd
 * is not theirs to arrange.
 */
export default function GroupInfoPage() {
  const params = useParams();
  const router = useRouter();
  const {
    db, me, t, serverMode, readGroup, groupRemove, groupTransfer, groupLeave, groupDelete,
    showToast, showConfirm,
  } = useApp();
  const [missing, setMissing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [busy, setBusy] = useState(false);
  const asked = useRef('');

  const roomId = String(params.gid ?? '');
  const group = useMemo(
    () => (db.groups || []).find(g => g.id === roomId),
    [db.groups, roomId],
  );

  // The inbox card carries faces, not the whole crowd, so the page asks the room
  // for its own list. Once per room: `readGroup` is not a stable identity, and an
  // effect that re-ran on every render would keep re-reading the same door.
  useEffect(() => {
    if (!serverMode || !roomId || asked.current === roomId) return;
    asked.current = roomId;
    readGroup(roomId)
      .then(read => { if (!read) setMissing(true); })
      .catch(() => {});
  }, [serverMode, roomId, readGroup]);

  const isAdmin = !!group && !!me && group.admin === me.id;
  // The write answers with the whole crowd, so the list under the buttons is the
  // server's newest answer rather than a column that has to be re-pulled.
  const crowd = useMemo(() => {
    const list = group?.members?.length ? group.members : group?.faces || [];
    return [...list].sort((a, b) => (a.id === group?.admin ? -1 : b.id === group?.admin ? 1 : a.name.localeCompare(b.name)));
  }, [group]);

  if (!me) {
    return <AppShell>
      <div className="empty-state">
        <span className="empty-state-icon">{IC.msg}</span>
        <h2>{t('needLogin')}</h2>
        <button type="button" className="empty-state-cta" onClick={() => router.push('/login')}>{t('signIn')}</button>
      </div>
    </AppShell>;
  }

  const remove = (id: string) => {
    showConfirm(t('groupRemoveAsk'), async () => {
      setBusy(true);
      const done = await groupRemove(roomId, id);
      setBusy(false);
      if (done) showToast(t('groupRemovedOk'));
    });
  };

  const hand = (memberId: string) => {
    showConfirm(t('transferAsk'), async () => {
      setBusy(true);
      const done = await groupTransfer(roomId, memberId);
      setBusy(false);
      if (done) {
        setTransferring(false);
        showToast(t('transferDone'));
      }
    });
  };

  const leave = () => {
    showConfirm(t('leaveAsk'), async () => {
      setBusy(true);
      const done = await groupLeave(roomId);
      setBusy(false);
      if (!done) return;
      showToast(t('leftGroup'));
      router.push('/messages');
    });
  };

  // Ending the room is not walking out of it: the words, the crowd and the row go for
  // everybody at once, which is why the asking says so before it lets the button through.
  const wipe = () => {
    showConfirm(t('deleteGroupAsk'), async () => {
      setBusy(true);
      const done = await groupDelete(roomId);
      setBusy(false);
      if (!done) return;
      showToast(t('groupDeleted'));
      router.push('/messages');
    });
  };

  if (!group) {
    return <AppShell>
      {serverMode && !missing ? (
        <div className="chat-skeleton" aria-hidden="true">
          <span className="sk-lines"><i /><i /></span>
          <span className="sk-lines right"><i /></span>
        </div>
      ) : (
        <div className="empty-state">
          <span className="empty-state-icon">{IC.users}</span>
          <h2>{t('groupGone')}</h2>
          <button type="button" className="empty-state-cta" onClick={() => router.push('/messages')}>{t('seeAllMessages')}</button>
        </div>
      )}
    </AppShell>;
  }

  return <AppShell>
    <div className="group-info">
      <div className="group-info-head">
        <button type="button" className="icon-btn" onClick={() => router.push(`/messages/g/${roomId}`)} aria-label={t('back')}>{IC.back}</button>
        <b>{t('groupInfo')}</b>
      </div>

      <div className="group-info-card">
        <GroupAvatar group={group} size={64} />
        <div className="group-info-name">
          <h1>{group.name || t('groupUntitled')}</h1>
          <p>{t('groupMembersN', { n: group.count || crowd.length })}</p>
        </div>
      </div>

      {isAdmin && <p className="group-info-note">{t('groupYouAdmin')}</p>}

      <h2 className="group-section-label">{t('members')}</h2>
      <ul className="group-info-list">
        {crowd.map(u => (
          <li key={u.id} className="group-member-row">
            <button
              type="button"
              className="group-member-open"
              onClick={() => router.push(`/u/${u.username}`)}
            >
              <Avatar user={u} size={44} />
              <span className="people-meta">
                <b>{u.name}{u.verified && <VerifiedBadge />}{u.id === me.id && <em> {t('you')}</em>}</b>
                <small>@{u.username}</small>
              </span>
            </button>
            {u.id === group.admin && <span className="group-admin-chip">{t('groupAdminIs')}</span>}
            {isAdmin && u.id !== me.id && (
              <button
                type="button"
                className="group-drop"
                disabled={busy}
                onClick={() => remove(u.id)}
              >
                {t('remove')}
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="group-acts">
        {isAdmin ? (
          <>
            <button type="button" className="group-act" onClick={() => setAdding(true)}>
              {IC.users}
              <span>{t('addPeople')}</span>
            </button>
            <button type="button" className="group-act" onClick={() => setTransferring(true)}>
              {IC.shield}
              <span>{t('transferAdmin')}</span>
            </button>
            <button type="button" className="group-act danger" disabled={busy} onClick={wipe}>
              {IC.x}
              <span>{t('deleteGroup')}</span>
            </button>
            <button type="button" className="group-act" disabled={busy} onClick={leave}>
              {IC.logout}
              <span>{t('leaveGroup')}</span>
            </button>
          </>
        ) : (
          <button type="button" className="group-act danger" disabled={busy} onClick={leave}>
            {IC.logout}
            <span>{t('leaveGroup')}</span>
          </button>
        )}
      </div>
    </div>

    {adding && (
      <GroupAddSheet roomId={roomId} exclude={crowd.map(u => u.id)} onClose={() => setAdding(false)} />
    )}

    {transferring && (
      <GroupTransferSheet
        members={crowd}
        busy={busy}
        onClose={() => setTransferring(false)}
        onPick={u => hand(u.id)}
      />
    )}
  </AppShell>;
}
