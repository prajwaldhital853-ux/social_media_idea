'use client';

import { useCallback, type MouseEvent } from 'react';
import { usePathname } from 'next/navigation';
import { useApp } from './AppContext';
import { refreshHeldLists, refreshPullers } from './lists';

/**
 * The one "read this page again" hand: lift the reader to the top, re-pull every list
 * the screen holds, and re-read the numbers that are not lists. The shell runs it when
 * a finger releases a pull, and a nav icon the reader is already standing on runs it
 * for a tap.
 */
export function usePageRefresh(): () => Promise<void> {
  const { serverMode, resync } = useApp();
  return useCallback(async () => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      if (serverMode) await Promise.all([refreshHeldLists(), refreshPullers(), resync()]);
      // A demo build has no server to ask, but the gesture still has to land
      // somewhere: a spinner that snaps straight back reads as a broken control.
      else await new Promise(resolve => setTimeout(resolve, 500));
    } catch { /* each list reports its own failure; the pull only has to unwind */ }
  }, [serverMode, resync]);
}

type Tap = (href: string) => (event: MouseEvent<HTMLAnchorElement>) => void;

/**
 * What a tap on a nav icon means. The icon of the page the reader is already standing on
 * is not a destination twice over — it is the site's own refresh: lift to the top and ask
 * for the newest rows. Any other href is left to the link.
 *
 * The match is exact, though the highlight next to it is not. A thread is `/messages`
 * with a name after it and the Chat icon rightly reads as live there, but a tap on that
 * icon is "take me back to the list", so it stays a link.
 */
export function useTabTap(): Tap {
  const pathname = usePathname();
  const refresh = usePageRefresh();
  return useCallback((href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (pathname !== href) return;
    event.preventDefault();
    void refresh();
  }, [pathname, refresh]);
}
