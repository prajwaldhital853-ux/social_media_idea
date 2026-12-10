'use client';

import { ReactNode, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import NavRail from './NavRail';
import TopBar from './TopBar';
import SuggestCard from './SuggestCard';
import Drawer from './Drawer';
import MobileNav from './MobileNav';
import SiteFooter from './SiteFooter';
import Toast from './Toast';
import PullToRefresh from './PullToRefresh';
import CreatePostModal from './CreatePostModal';
import CreateChooser from './CreateChooser';
import { usePageRefresh } from '@/lib/usePageRefresh';

const WARM_ROUTES = ['/explore', '/video', '/marketplace', '/create', '/notifications', '/messages', '/wallet', '/saved', '/scheduled', '/settings', '/signup', '/login', '/forgot'];

// Every page mounts its own shell, so a shell that paints nothing until an
// effect has run drops the top bar, the rail and the page for a frame on each
// navigation — which reads as a refresh. One boot per session is all that
// hydration needs, because the server bundle never runs the effect.
let booted = false;

interface AppShellProps {
  children: ReactNode;
  /**
   * Paint the page's own markup in the HTML the server hands out, before the browser has
   * mounted the chrome around it.
   *
   * A crawler is handed that HTML and nothing else, and this shell answers `null` until it
   * has mounted, so every screen in the app arrives at Google as an empty document: three
   * words, no links, no pictures. A page that is empty on arrival is one Google will not
   * index, and it says so out loud ("Page cannot be indexed: Soft 404"). A shelf that wants
   * to be found asks for this, and hands the browser its first rows so the markup it paints
   * is the real shelf rather than a skeleton.
   */
  paintServer?: boolean;
}

export default function AppShell({ children, paintServer }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const focusedPage = pathname.startsWith('/post/') || pathname === '/explore' || pathname === '/create';
  const postPage = pathname.startsWith('/post/');
  const inChat = /^\/messages\/[^/]+/.test(pathname);
  const profilePage = pathname.startsWith('/u/');
  // Only the feed is a column of cards on the gray canvas; every other screen
  // keeps its own white sheet, so a shared background cannot wash out a page.
  const feedPage = pathname === '/';
  // The inbox and a thread are one messenger surface, so the calm column steps
  // aside and the chat owns the whole width behind the top bar.
  const messengerPage = pathname === '/messages' || pathname.startsWith('/messages/');
  // Browsing listings is a grid, not a column: it reads better edge to edge.
  const marketPage = pathname === '/marketplace' || pathname.startsWith('/marketplace/');
  // Settings is one stack of switches. Suggested people beside it only make the
  // own column look narrower than it is.
  const settingsPage = pathname === '/settings';
  // The people page is itself a column of suggested faces; a second
  // "Suggested for you" beside it only pushed the list down — and an empty calm
  // band is still a band, so the whole column goes.
  const peoplePage = pathname === '/people';
  // The wallet is a stack of tables. A suggestion column beside a balance only
  // makes the numbers look like a footnote.
  const walletPage = pathname === '/wallet' || pathname.startsWith('/wallet/');
  const calmPage = !focusedPage && !settingsPage && !peoplePage && !walletPage;
  const [mounted, setMounted] = useState(booted);
  useEffect(() => {
    booted = true;
    setMounted(true);
  }, []);

  // A chat thread and the composer own the vertical drag: on a thread a downward
  // pull is "read the older messages", and the sheet has nothing to re-pull.
  const pullable = !inChat && pathname !== '/create';

  // One gesture for the whole page, shared with the nav icons: the reader is lifted to
  // the top, every list this screen reads is re-pulled from page one — and because a
  // rebuild empties the rows first, each section draws its own skeleton and then the new
  // data. The session rides along, so a screen with no list (a profile header, a
  // balance, the badges) still answers with something fresher.
  const refresh = usePageRefresh();

  // A chat thread pins the screen: the box sizes itself to the space that is really
  // there and scrolls inside itself, so the page must have no room to move when a
  // keyboard arrives. That refusal has to be readable by every iPhone that has one,
  // so the thread is announced on the root element instead of being matched with
  // `:has()`, which an older Safari cannot evaluate and would skip the whole rule.
  useEffect(() => {
    const root = document.documentElement;
    if (!inChat) return;
    root.setAttribute('data-chat', '');
    // The Home Screen install is the only surface where iOS answers the keyboard by
    // moving the whole page, and it moves the web view's own scroll rather than the
    // document's, which no overflow rule can refuse. A body fixed to the screen leaves
    // that scroll nothing to travel. A Safari tab is answered by the browser and is
    // left exactly as it is.
    const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true
      || window.matchMedia('(display-mode: standalone)').matches;
    if (installed) root.setAttribute('data-chat-app', '');
    return () => {
      root.removeAttribute('data-chat');
      root.removeAttribute('data-chat-app');
    };
  }, [inChat]);

  useEffect(() => {
    if (!mounted) return;
    const idle = window.requestIdleCallback ?? ((fn: IdleRequestCallback) => setTimeout(fn, 300));
    const handle = idle(() => WARM_ROUTES.forEach(route => router.prefetch(route)));
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(handle as number);
      else clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    };
  }, [mounted, router]);

  if (!mounted) return paintServer ? <>{children}</> : null;

  return (
    <div className={`shell ${focusedPage ? 'focused-page' : ''} ${postPage ? 'post-page' : ''} ${inChat ? 'chat-page' : ''} ${feedPage ? 'feed-page' : ''} ${messengerPage ? 'messenger-page' : ''} ${marketPage ? 'market-page' : ''} ${settingsPage ? 'settings-page' : ''} ${walletPage ? 'wallet-page' : ''}`}>
      {!focusedPage && <TopBar />}
      <NavRail />
      <main className="main">
        <div className="page-enter" key={pathname}>
          {children}
          {!focusedPage && profilePage && <SiteFooter />}
        </div>
      </main>
      {calmPage && (
        <aside className="side-calm">
          <SuggestCard />
        </aside>
      )}
      <Drawer />
      <MobileNav />
      <CreatePostModal />
      <CreateChooser />
      {pullable && <PullToRefresh onRefresh={refresh} />}
      <Toast />
    </div>
  );
}