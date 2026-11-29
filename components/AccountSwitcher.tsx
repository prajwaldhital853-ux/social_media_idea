'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Avatar from '@/components/Avatar';
import { useApp } from '@/lib/AppContext';
import { useDismiss } from '@/lib/useDismiss';
import { User } from '@/lib/types';

const SWITCH = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M16 4l4 4-4 4" />
    <path d="M20 8H8" />
    <path d="M8 20l-4-4 4-4" />
    <path d="M4 16h12" />
  </svg>
);

const CROSS = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
    strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const PLUS = (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
    strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

/**
 * The accounts this browser may be handed back to without a password.
 *
 * The list is the server's, never a copy kept in local storage: an account is
 * offered only while the session that earned it is still alive, so signing out,
 * an admin lock or an expiry takes the button's row away on the next read. The
 * button itself belongs to a signed-in member on any device, since it is also
 * the door that puts a second account onto this browser.
 */
export default function AccountSwitcher() {
  const router = useRouter();
  const {
    t, saved, refreshSaved, switchAccount, removeSaved, showConfirm, showToast, serverMode, ready, isAuthenticated,
  } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, box, () => setOpen(false));

  useEffect(() => {
    if (!serverMode || !ready) return;
    void refreshSaved();
  }, [serverMode, ready, refreshSaved]);

  const others = saved.filter(row => !row.is_current);
  if (!serverMode || !isAuthenticated) return null;

  const current = saved.find(row => row.is_current);
  const full = saved.length >= 3;

  const act = async (id: string) => {
    if (busy) return;
    setBusy(id);
    const result = await switchAccount(id);
    setBusy('');
    setOpen(false);
    if (!result.ok) showToast(result.detail || t('switchFailed'));
    else if (result.user) showToast(`${t('switchedTo')} @${result.user.username}`);
  };

  const drop = (id: string) => {
    setOpen(false);
    showConfirm(t('removeAccountAsk'), () => { void removeSaved(id); });
  };

  return (
    <div className="post-menu-wrap acct-switch" ref={box}>
      <button
        type="button"
        className={`icon-btn${busy ? ' busy' : ''}`}
        aria-label={t('switchAccount')}
        title={t('switchAccount')}
        aria-expanded={open}
        disabled={!!busy}
        onClick={() => { setOpen(v => !v); if (!open) void refreshSaved(); }}
      >
        {SWITCH}
      </button>
      {open && (
        <div className="post-menu profile-menu acct-menu" onClick={e => e.stopPropagation()}>
          <div className="acct-menu-head">{t('switchAccountsTitle')}</div>
          {current && (
            <div className="acct-row is-current">
              <Avatar user={current as unknown as User} size={34} />
              <span className="acct-row-name">@{current.username}</span>
              <span className="acct-row-tag">{t('accountActive')}</span>
            </div>
          )}
          {others.map(row => (
            <div className="acct-row" key={row.id}>
              <button type="button" className="acct-row-pick" disabled={!!busy} onClick={() => void act(row.id)}>
                <Avatar user={row as unknown as User} size={34} />
                <span className="acct-row-name">
                  @{row.username}
                  {row.name && row.name !== row.username && (
                    <span className="acct-row-sub">{row.name}</span>
                  )}
                </span>
              </button>
              <button
                type="button"
                className="acct-row-drop"
                aria-label={t('removeThisAccount')}
                onClick={() => drop(row.id)}
              >
                {CROSS}
              </button>
            </div>
          ))}
          {others.length === 0 && !full && (
            <div className="acct-menu-note">{t('noSavedAccounts')}</div>
          )}
          <button type="button" className="post-menu-item acct-add" onClick={() => { setOpen(false); router.push('/login?add=1'); }}>
            {PLUS}<span>{t('addAnotherAccount')}</span>
          </button>
          {full && <div className="acct-menu-note">{t('switchLimitNote')}</div>}
        </div>
      )}
    </div>
  );
}
