import { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, type HostInstance, LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The two numbers the site publishes from `components/ViewportSync.tsx`, measured the same
 * way it measures them.
 *
 * `--keyboard-bottom` is `max(0, innerHeight - visualViewport.height - offsetTop)`: the part
 * of the keys the layout has not already given up. React Native gives the same answer from
 * one reading, because a window that shrinks for the keyboard also moves its own bottom edge
 * up to the keys. The surface that has to stay reachable is laid out, its bottom is found
 * against the screen, and whatever is left between that edge and the top of the keys is what
 * the reader has to lift by:
 *
 *   `pad  = max(0, keys - gap)`   the part of the keys that really covers this surface
 *   `foot = max(0, inset - gap)`  the part of the phone's own bar still below it
 *
 * `gap` is the whole trick and it costs nothing to know: a window that resized for the keys
 * reports a gap that already contains them, so `pad` lands on 0 and the bar is not lifted
 * twice; a window that ended above the navigation bar reports that bar as its gap, so the
 * strip that used to sit under the comment field and under the share sheet is never painted;
 * a screen drawn edge to edge reports no gap at all and takes the full inset.
 *
 * Nothing is tweened, which is what the site does: it writes the property and lets the panel
 * re-lay in one step, and `html[data-typing='true'] .comments-sheet { animation: none }`
 * keeps a resize from replaying the entry. The reading is taken a beat after the last event,
 * because the keys and the surface's reflow arrive in either order on Android, and answering
 * the first of the two is what made the panel jump up and then back down again.
 */
export default function useKeyboardBand() {
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(0);
  const [gap, setGap] = useState(0);
  const [pad, setPad] = useState(0);
  const [foot, setFoot] = useState(0);
  const laid = useRef(false);
  const surface = useRef<HostInstance | null>(null);

  // The gap is the room between the surface's own bottom edge and the screen's, so it
  // has to be read against the WINDOW. An `onLayout` box is parent-relative: a surface
  // laid out under a page's top bar spent that bar on the bottom band, and the phone's
  // own navigation bar went unpainted under the comment field and under the share tray.
  const onLayout = useCallback((_e: LayoutChangeEvent) => {
    laid.current = true;
    const node = surface.current;
    if (!node) { setGap(0); return; }
    node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
      setGap(Math.max(0, Dimensions.get('screen').height - (Math.max(0, Math.round(y)) + Math.round(h))));
    });
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates?.height || 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  useEffect(() => {
    const at = setTimeout(() => {
      setPad(Math.max(0, keyboard - gap));
      setFoot(laid.current ? Math.max(0, insets.bottom - gap) : insets.bottom);
    }, keyboard ? 90 : 0);
    return () => clearTimeout(at);
  }, [gap, keyboard, insets.bottom]);

  return { keyboard, pad, foot, onLayout, surface };
}
