'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '@/lib/AppContext';
import type { FeatureName } from '@/lib/AppContext';
import { useNewCount } from '@/lib/newCount';
import { IC } from '@/lib/icons';
import ThemeToggle from './ThemeToggle';
import BrandLogo from './BrandLogo';

type Tab = { href: string; label: string; icon: ReactNode; self: boolean; gate?: FeatureName };

export default function MobileNav({ barOnly = false }: { barOnly?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const { me, db, openDrawer, t, featureLock, openCreateChooser } = useApp();
  const focusedPage = pathname.startsWith('/post/') || pathname === '/explore' || pathname === '/create';
  const inChat = /^\/messages\/[^/]+/.test(pathname);
  const [compactPost, setCompactPost] = useState(false);
  const unread = db.unread ? db.unread.notifications : (me ? db.notifications.filter(n => n.uid === me.id && !n.read).length : 0);
  // The chat tab counts the same rows the desktop rail counts, so a message that
  // arrived while this screen was open does not hide behind the bell it also raised.
  const unreadMsg = db.unread ? db.unread.messages : (me ? db.messages.filter(m => m.to === me.id && !m.read).length : 0);
  const feedNew = useNewCount('feed');
  const reelsNew = useNewCount('reels');

  useEffect(() => {
    let lastY = Math.max(0, window.scrollY);
    setCompactPost(false);
    const onScroll = () => {
      const y = Math.max(0, window.scrollY);
      if (y < 24) setCompactPost(false);
      else if (Math.abs(y - lastY) >= 6) setCompactPost(y > lastY);
      if (Math.abs(y - lastY) >= 6) lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [pathname]);

  const profileHref = me ? `/u/${me.username}` : '/login';
  const tabs: Tab[] = [
    { href: '/', label: t('home'), icon: IC.home, self: false },
    { href: '/video', label: t('video'), icon: IC.video, self: false, gate: 'video' },
    { href: '/messages', label: 'Chat', icon: IC.msg, self: false, gate: 'messages' },
    { href: '/marketplace', label: t('marketplace'), icon: IC.store, self: false, gate: 'marketplace' },
    // The tab is the profile itself. Routing it through /profile rendered an
    // empty page and then replaced it, which read as a refresh.
    { href: profileHref, label: t('profile'), icon: IC.user, self: true },
  ];

  // The +N counters ride the Home and Video icons: red while new work exists,
  // zeroed by opening the page it counts.
  const badgeFor = (href: string) => (
    href === '/' && feedNew > 0 ? feedNew : href === '/video' && reelsNew > 0 ? reelsNew : 0
  );

  if (focusedPage || inChat) return null;

  const renderTabs = () => tabs.map(tab => {
    const active = tab.href === '/' ? pathname === '/' : tab.self ? pathname === profileHref : pathname.startsWith(tab.href);
    const fresh = badgeFor(tab.href);
    const chat = tab.href === '/messages' ? unreadMsg : 0;
    const lock = tab.gate ? featureLock(tab.gate) : null;
    return <Link key={tab.href} href={tab.href} aria-label={tab.label} aria-current={active ? 'page' : undefined} title={lock ? lock.msg : tab.label}
      className={`mnav-tab ${active ? 'active' : ''}${lock ? ' f-off' : ''}`} {...(lock ? lock.props : {})}>
      {tab.icon}
      {fresh > 0 && !lock && <span className="mnav-new">{fresh > 99 ? '99+' : `+${fresh}`}</span>}
      {chat > 0 && !lock && <span className="mnav-badge mnav-badge-tab" aria-label={`${chat} unread messages`}>{chat > 9 ? '9+' : chat}</span>}
    </Link>;
  });

  if (barOnly) {
    return (
      <nav className="mobile-nav" aria-label="Primary mobile navigation">
        {renderTabs()}
      </nav>
    );
  }

  return (
    <>
      <header className="m-top">
        <button type="button" className="mnav-circle m-drawer" onClick={openDrawer} aria-label="Open menu">{IC.menu}</button>
        <BrandLogo height={30} className="m-brand" />
        <Link className="m-search" href="/explore" aria-label="Search Exposing">{IC.search}<span>Search Exposing</span></Link>
        <Link href="/notifications" className="mnav-circle" aria-label={t('notifications')}>
          {IC.bell}
          {unread > 0 && <span className="mnav-badge">{unread > 9 ? '9+' : unread}</span>}
        </Link>
        <ThemeToggle compact />
      </header>

      {pathname === '/' && <button
        type="button"
        className={`post-fab ${compactPost ? 'is-compact' : ''}`}
        onClick={() => me ? openCreateChooser() : router.push('/login')}
        aria-label="Create post or reel"
        aria-haspopup="dialog"
      >
        <span className="post-fab-label">Post</span>
        <span className="post-fab-plus" aria-hidden="true">{IC.plus}</span>
      </button>}

      <nav className="mobile-nav" aria-label="Primary mobile navigation">
        {renderTabs()}
      </nav>
    </>
  );
}
