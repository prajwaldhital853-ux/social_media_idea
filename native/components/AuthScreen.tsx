import React, {
  ComponentProps, createContext, useContext, useEffect, useRef, useState,
} from 'react';
import {
  Dimensions, Keyboard, ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import type { StyleProp, TextStyle, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dark as theme } from '../lib/theme';

interface Kit {
  /**
   * Bring a field, and whatever opens underneath it, above the keyboard. `room`
   * is how tall the thing under the box is: a city list asks for its own height so
   * the rows land on screen rather than behind the keys.
   */
  lift: (node: React.ComponentRef<typeof View> | null, room?: number) => void;
}

const NoKit: Kit = { lift: () => undefined };
const KitCtx = createContext<Kit>(NoKit);

/**
 * A form page that is not one of the sign-in screens can still hand the fields their
 * scroll-away-from-the-keys answer, which is what the city list and the pickers ask
 * for. The provider is the same kit, so those components stay unchanged.
 */
export const LiftProvider = KitCtx.Provider;

export function useLift(): Kit['lift'] {
  return useContext(KitCtx).lift;
}

interface Props {
  children: React.ReactNode;
  toast?: string;
}

/**
 * The frame every sign-in side screen sits in: the site's auth pages force the
 * dark theme, so this does too, whatever the phone's own setting is.
 *
 * The keyboard shrinks the frame instead of covering it. Under edge-to-edge the
 * window no longer resizes on its own, which left the password box sitting under
 * the keys with nothing able to reach it, so the height the keyboard takes is
 * counted here and handed back as padding.
 */
export default function AuthScreen({ children, toast }: Props) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const offset = useRef(0);
  const keys = useRef(0);
  const [keyboard, setKeyboard] = useState(0);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keys.current = e.endCoordinates?.height || 0;
      setKeyboard(keys.current);
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keys.current = 0;
      setKeyboard(0);
    });
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const lift = (node: React.ComponentRef<typeof View> | null, room = 0) => {
    const sv = scroll.current;
    if (!node || !sv) return;
    node.measureInWindow((_x, y, _w, h) => {
      const band = Dimensions.get('window').height - keys.current;
      const needs = y + h + room;
      if (needs <= band - 16) return;
      // A field is parked a hand below the top rather than only pushed clear of the
      // keys, because the list that opens under it needs the same room twice over.
      const dy = Math.min(needs - (band - 16), Math.max(0, y - 96));
      sv.scrollTo({ y: Math.max(0, offset.current + dy), animated: true });
    });
  };

  const floor = keyboard ? keyboard : insets.bottom;

  return (
    <KitCtx.Provider value={{ lift }}>
      <View style={[s.screen, { paddingTop: insets.top, paddingBottom: floor }]}>
        <StatusBar barStyle="light-content" />
        <ScrollView
          ref={scroll}
          style={s.scroll}
          contentContainerStyle={s.body}
          onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          overScrollMode="always"
        >
          {/* Auto margins, not centering: a centered box taller than the screen has
              its top cut off above the scroll range, which is a form nobody can read. */}
          <View style={s.center}>{children}</View>
        </ScrollView>
        {toast ? (
          <View style={[s.toast, { bottom: floor + 16 }]}>
            <Text style={s.toastText}>{toast}</Text>
          </View>
        ) : null}
      </View>
    </KitCtx.Provider>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { flex: 1 },
  body: { flexGrow: 1, paddingHorizontal: 20, paddingVertical: 28 },
  center: { marginVertical: 'auto', width: '100%', maxWidth: 540, alignSelf: 'center' },
  field: { width: '100%', marginBottom: 12 },
  input: {
    width: '100%', borderWidth: 1, borderColor: theme.line, borderRadius: 4,
    backgroundColor: theme.paper, color: theme.ink, fontSize: 15,
    paddingHorizontal: 16, paddingVertical: 14,
  },
  inputOn: { borderColor: theme.brand, borderWidth: 2 },
  toast: {
    position: 'absolute', left: 10, right: 10,
    backgroundColor: theme.ink,
    borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9,
  },
  toastText: { fontSize: 13, fontWeight: '500', lineHeight: 18, color: theme.paper },
});

interface InputProps extends ComponentProps<typeof TextInput> {
  wrapStyle?: StyleProp<ViewStyle>;
  fieldStyle?: StyleProp<TextStyle>;
}

/** A sign-in box that gets itself out from under the keyboard when it is tapped. */
export function AuthInput({ wrapStyle, fieldStyle, onFocus, onBlur, ...rest }: InputProps) {
  const lift = useLift();
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const [on, setOn] = useState(false);
  return (
    <View ref={box} style={[s.field, wrapStyle]}>
      <TextInput
        placeholderTextColor={theme.muted}
        {...rest}
        style={[s.input, on ? s.inputOn : null, fieldStyle]}
        onFocus={(e) => {
          setOn(true);
          lift(box.current);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOn(false);
          onBlur?.(e);
        }}
      />
    </View>
  );
}
