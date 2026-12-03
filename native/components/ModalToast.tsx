import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Toast } from './Chrome';

/**
 * A small dark pill for a sheet that is itself a modal. The page-level toast sits under the
 * sheet and is never seen, so the sheet has to speak for itself while it is open: an error
 * during a submit lands here, and a success lands on the page after the sheet has closed.
 */

export function useModalToast() {
  const [message, setMessage] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = useCallback((msg: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(msg);
    timer.current = setTimeout(() => setMessage(''), 2600);
  }, []);
  const close = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setMessage('');
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return { message, say, close };
}

export function ModalToast({ message, onClose }: { message: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return <Toast message={message} floor={insets.bottom} onClose={onClose} />;
}
