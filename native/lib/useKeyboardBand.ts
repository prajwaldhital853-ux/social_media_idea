import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Keyboard } from 'react-native';

/**
 * The room the keys leave, measured the way the site measures it.
 *
 * `ViewportSync` publishes `--keyboard-bottom` as the *difference* between the layout
 * viewport and the visible one, because a browser shrinks the page for the keys on some
 * platforms and paints them straight over the page on others. React Native splits the
 * same way, and a modal window resizes on its own without the screen behind it knowing,
 * so the subtraction is taken against the surface that has to move: the height that
 * surface held before the keys arrived, against the height it holds now.
 *
 * The reading is taken a beat after the last of the two events, since the keyboard's
 * arrival and the surface's reflow land in either order. Measuring in the same frame the
 * keys report is what threw a bar up twice its distance and back.
 */
export default function useKeyboardBand() {
  const [keyboard, setKeyboard] = useState(0);
  const [height, setHeight] = useState(0);
  const [pad, setPad] = useState(0);
  const band = useRef(new Animated.Value(0));
  const full = useRef(0);

  const onLayout = useCallback((e: { nativeEvent: { layout: { height: number } } }) => {
    setHeight(Math.round(e.nativeEvent.layout.height));
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboard(e.endCoordinates?.height || 0);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  useEffect(() => {
    let done = false;
    const run = () => {
      if (done) return;
      const next = keyboard ? Math.max(0, keyboard - Math.max(0, full.current - height)) : 0;
      setPad(next);
      Animated.timing(band.current, {
        toValue: next, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: false,
      }).start();
    };
    const at = setTimeout(run, keyboard ? 110 : 0);
    return () => { done = true; clearTimeout(at); };
  }, [band, height, keyboard]);

  // Keys away, whatever the surface holds is the whole of it: a rotation, or a nav bar
  // that came and went, folds into the baseline instead of being read as a keyboard.
  if (!keyboard) full.current = height || full.current;
  else if (height > full.current) full.current = height;

  return { keyboard, pad, band: band.current, onLayout };
}
