import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, LayoutChangeEvent } from 'react-native';

/**
 * The room the keys leave, measured the way the site measures it.
 *
 * `ViewportSync` publishes `--keyboard-bottom` as the difference between the layout
 * viewport and the visible one, because a browser shrinks the page for the keys on some
 * platforms and paints them straight over the page on others, and a modal window does
 * whichever its own window was told to do. React Native splits the same way, so nothing
 * is guessed from a height: the surface that has to move reports the height it held
 * before the keys and the height it holds now, and only what it did not give back is
 * added as padding.
 *
 * A window that shrank for the keys has taken the whole of the band, so the padding is
 * zero and the bar rides up on its own. A window that painted the keys over it kept its
 * height, so the whole of the band comes back as padding. Which event arrives first does
 * not matter: the baseline is the tallest the surface has ever been, and a keyboard can
 * never lower it. Only a turn of the phone can, which is known by the width changing.
 *
 * `band` rides the same distance on the keyboard's own clock for a node that is already
 * an Animated view; `pad` is the same number for one that is not.
 */
export default function useKeyboardBand() {
  const [keyboard, setKeyboard] = useState(0);
  const [height, setHeight] = useState(0);
  const [pad, setPad] = useState(0);
  const band = useRef(new Animated.Value(0));
  const full = useRef(0);
  const wide = useRef(0);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    const w = Math.round(width);
    const at = Math.round(h);
    if (w !== wide.current) {
      wide.current = w;
      full.current = 0;
    }
    if (!full.current || at > full.current) full.current = at;
    setHeight(at);
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates?.height || 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  useEffect(() => {
    const left = keyboard && full.current && height
      ? Math.max(0, keyboard - Math.max(0, full.current - height))
      : 0;
    setPad(left);
    Animated.timing(band.current, {
      toValue: left, duration: 190, easing: Easing.out(Easing.quad), useNativeDriver: false,
    }).start();
  }, [band, height, keyboard]);

  return { keyboard, pad, band: band.current, onLayout };
}
