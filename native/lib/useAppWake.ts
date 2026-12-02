import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * The moment the reader comes back to the app.
 *
 * The site has `document.visibilitychange`, and `lib/AppContext.tsx` answers it by
 * reopening the live wire and re-pulling everything the screen holds — however short the
 * tab was asleep. React Native has no such event for a phone: the app is told it left the
 * foreground and that it came back, and while it is away the operating system stops the
 * timers, so nothing is read and nothing is missed quietly. The tick below is the same
 * signal, and a screen that re-reads on it shows what a reload would have shown.
 */
export default function useAppWake() {
  const [wokeAt, setWokeAt] = useState(0);

  useEffect(() => {
    let was = AppState.currentState;
    const sub = AppState.addEventListener('change', next => {
      const back = next === 'active' && was !== 'active';
      was = next;
      if (back) setWokeAt(Date.now());
    });
    return () => sub.remove();
  }, []);

  return wokeAt;
}
