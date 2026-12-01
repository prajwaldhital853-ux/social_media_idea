'use client';

import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import ConversationList from '@/components/ConversationList';
import ThemeToggle from '@/components/ThemeToggle';
import { useApp } from '@/lib/AppContext';
import { useInbox } from '@/lib/useInbox';
import { IC } from '@/lib/icons';

export default function MessagesPage() {
  const router = useRouter();
  const { me, t, featureLock } = useApp();
  const chatOff = featureLock('messages');
  // Shared cache with the column below; here it is only the header count. The
  // column is gated on the seat rather than on the resolved row: a re-built cache
  // that misses the self row for one render would otherwise tear the inbox down
  // and drop the reader at the top of a page that is suddenly three rows tall.
  const { conversations, selfId } = useInbox();
  const totalUnread = conversations.reduce((n, c) => n + c.unread, 0);

  const head = (
    <header className="header home-header">
      <div className="home-header-row">
        <div className="home-header-copy">
          <h1 className="header-title">{t('messages')}</h1>
          <p className="header-sub">{totalUnread > 0 ? `${totalUnread} ${t('unread')}` : t('inbox')}</p>
        </div>
        <div className="header-actions">
          {me && <ThemeToggle compact />}
        </div>
      </div>
    </header>
  );

  return <AppShell>
    <div className="inbox-view messenger">
      <div className="messenger-side">
        {chatOff && <p className="feature-off-note">{chatOff.msg}</p>}
        {!selfId ? (
          <div className="empty-state">
            <span className="empty-state-icon">{IC.msg}</span>
            <h2>{t('needLogin')}</h2>
            <button type="button" className="empty-state-cta" onClick={() => router.push('/login')}>{t('signIn')}</button>
          </div>
        ) : (
          <ConversationList head={head} />
        )}
      </div>
      <div className="messenger-main">
        {selfId && (
          <div className="messenger-empty">
            <span className="messenger-empty-icon">{IC.msg}</span>
            <h2>{t('chooseConversation')}</h2>
            <p>{t('chooseConversationSub')}</p>
          </div>
        )}
      </div>
    </div>
  </AppShell>;
}
