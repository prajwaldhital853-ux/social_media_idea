import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ConfirmBar from '../components/ConfirmBar';
import { BOTTOM_BAR } from '../components/Chrome';

/**
 * `showConfirm` in the app, which is the site's `confirmBox` in the store: one question
 * hung over the viewport rather than inside the row that asked it. `components/Toast.tsx`
 * portals that bar to the body, and a phone has no body to portal into, so the bar lives
 * above every screen here and any card can raise it.
 *
 * A dialog that is itself a window — the promote sheet — cannot be asked from here, so it
 * carries its own `ConfirmBar` inside. The words and the buttons are the same ones.
 */

interface Question {
  text: string;
  onYes: () => void;
  /** Screens that carry no bar of their own, like the wallet, ask the question lower. */
  floor?: number;
}

interface Confirm {
  ask: (text: string, onYes: () => void, floor?: number) => void;
}

const NoAsk = () => undefined;
const Ctx = createContext<Confirm>({ ask: NoAsk });

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const [question, setQuestion] = useState<Question | null>(null);
  const ask = useCallback((text: string, onYes: () => void, floor?: number) => {
    setQuestion({ text, onYes, floor });
  }, []);
  const hide = useCallback(() => setQuestion(null), []);
  const value = useMemo(() => ({ ask }), [ask]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {!!question && (
        <ConfirmBar
          text={question.text}
          floor={question.floor ?? BOTTOM_BAR + 16 + insets.bottom}
          onCancel={hide}
          onYes={() => { const run = question.onYes; run(); }}
        />
      )}
    </Ctx.Provider>
  );
}

/** The card's Delete button asks this before it tears the row out of the list. */
export function useConfirm(): Confirm {
  return useContext(Ctx);
}
