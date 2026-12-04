'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import ChatThread from '@/components/ChatThread';
import ConversationList from '@/components/ConversationList';
import { useApp } from '@/lib/AppContext';
import { IC } from '@/lib/icons';

/**
 * A room's own thread. It is addressed by the conversation's id rather than by a
 * handle, so the inbox row's `g` key and the URL say the same thing, and the room
 * is read once from its own page: the thread's list carries the name in its head,
 * but the header cannot be drawn from a list that has not answered yet.
 */
export default function GroupThreadPage() {
  const params = useParams();
  const router = useRouter();
  const { db, me, t, serverMode, readGroup, ready } = useApp();
  const [missing, setMissing] = useState(false);

  const roomId = String(params.gid ?? '');
  const group = useMemo(
    () => (db.groups || []).find(g => g.id === roomId),
    [db.groups, roomId],
  );

  useEffect(() => {
    if (!serverMode || !roomId || group) return;
    let live = true;
    readGroup(roomId)
      .then(read => { if (live && !read) setMissing(true); })
      .catch(() => {});
    return () => { live = false; };
  }, [serverMode, roomId, group, readGroup]);

  if (!me) {
    return <AppShell>
      {ready && <div className="empty-state">
        <span className="empty-state-icon">{IC.msg}</span>
        <h2>{t('needLogin')}</h2>
        <button type="button" className="empty-state-cta" onClick={() => router.push('/login')}>{t('signIn')}</button>
      </div>}
    </AppShell>;
  }

  const side = (
    <div className="messenger-side">
      <ConversationList head={<h1 className="messenger-side-title">{t('messages')}</h1>} activeId={`g${roomId}`} />
    </div>
  );

  const main = !group
    ? serverMode && !missing ? (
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
    )
    : <ChatThread group={group} />;

  return <AppShell>
    <div className="inbox-view messenger">
      {side}
      <div className="messenger-main">{main}</div>
    </div>
  </AppShell>;
}
