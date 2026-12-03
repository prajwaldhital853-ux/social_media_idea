import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import ShareSheet, { ShareArt } from '../components/ShareSheet';

/**
 * One share dialog for the whole app, opened from wherever the button lives.
 *
 * `components/ShareDialog.tsx` calls `createPortal(..., document.body)`, so the page it
 * belongs to is only the thing that asked: the dialog itself is a child of the body, and
 * opening it repaints nothing behind it. Mounted inside a feed row instead, the panel is
 * a child of that row's own cell, so the tap that opens it re-renders the card it sits in
 * and builds the panel in the same frame — which is what made the share button feel heavy.
 */

interface Request {
  url: string;
  title: string;
  text?: string;
  preview?: ShareArt;
  /** A share to named people carries them; a link handed to another app carries nobody. */
  onShared: (people?: number[]) => void;
  onToast: (message: string) => void;
}

interface Share {
  open: (request: Request) => void;
}

const Empty = () => {};
const Ctx = createContext<Share>({ open: Empty });

export function ShareProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const open = useCallback((next: Request) => { setRequest(next); }, []);
  const close = useCallback(() => { setRequest(null); }, []);
  const value = useMemo(() => ({ open }), [open]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {!!request && (
        <ShareSheet
          url={request.url}
          title={request.title}
          text={request.text}
          preview={request.preview}
          onShared={request.onShared}
          onClose={close}
          onToast={request.onToast}
        />
      )}
    </Ctx.Provider>
  );
}

/** The card's Share button asks this to open the dialog; it carries the answer home. */
export function useShare() {
  return useContext(Ctx);
}
