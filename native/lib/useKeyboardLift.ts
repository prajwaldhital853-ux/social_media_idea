import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, LayoutChangeEvent } from 'react-native';

/**
 * How far a column has to be lifted so its foot sits above the keys, asked of the column
 * itself rather than of the screen.
 *
 * Every number Android offers about the keyboard is counted from a different edge than the
 * page is laid out from: the keys' height from the bottom of the screen, their top from the
 * top of it, and the window's height shrinks for the IME even on a build whose layout never
 * moves. Each is right on its own and each is off by a system bar against the others, and a
 * lift built on any one of them puts the composer back under the keys by exactly that strip.
 *
 * The column cannot be wrong about itself. Its tallest height at the current width, less its
 * height while the keys are up, is the room the platform gave up on its own; the rest of the
 * keys is what has to be paid for here. A build that resizes the window reports the whole debt
 * and nothing is lifted twice; a build that paints the keys over the page reports nothing and
 * takes their full height as the lift.
 *
 * Returns `keyboard` (the raw height of the keys, for anything that has to know they are up),
 * `lift` (what is still owed) and `onLayout` (the column's own layout handler).
 */
export default function useKeyboardLift() {
  const [keyboard, setKeyboard] = useState(0);
  const [given, setGiven] = useState(0);
  const room = useRef({ width: 0, height: 0 });
  const keys = useRef(0);
  keys.current = keyboard;

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', e => setKeyboard(e.endCoordinates?.height || 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const box = e.nativeEvent.layout;
    // The keys' event and the window's reflow arrive in either order, so only a taller reading
    // counts as the room, and a turned phone starts the record over instead of measuring itself
    // against the other orientation.
    if (!keys.current) {
      if (box.width !== room.current.width) room.current = { width: box.width, height: box.height };
      else if (box.height > room.current.height) room.current.height = box.height;
      return;
    }
    setGiven(Math.max(0, room.current.height - box.height));
  }, []);

  return { keyboard, lift: Math.max(0, keyboard - given), onLayout };
}
