import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../lib/AppContext';

/**
 * The site's `showConfirm`: the question is the same dark bar the answers arrive in,
 * laid across the foot of the window with Cancel and Yes on it — never a native dialog,
 * which would be the platform's own window over the page the reader is standing in.
 */

interface Props {
  text: string;
  floor: number;
  onCancel: () => void;
  onYes: () => void;
}

export default function ConfirmBar({ text, floor, onCancel, onYes }: Props) {
  const { theme, t } = useApp();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(rise, { toValue: 1, duration: 200, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [rise]);

  /** The answer runs after the bar is gone, so a slow delete cannot leave a dead question up. */
  const yes = () => {
    onCancel();
    onYes();
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      accessibilityRole="alert"
      style={[s.wrap, {
        bottom: floor,
        opacity: rise,
        transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
      }]}
    >
      <View style={[s.bar, { backgroundColor: theme.ink }]}>
        <Text allowFontScaling={false} style={[s.text, { color: theme.paper }]}>{text}</Text>
        <View style={s.actions}>
          <Pressable accessibilityRole="button" onPress={onCancel} style={({ pressed }) => [s.btn, pressed ? s.pressed : null]}>
            <Text allowFontScaling={false} style={[s.btnText, { color: theme.paper }]}>{t('cancel')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={yes}
            style={({ pressed }) => [s.btn, s.solid, { backgroundColor: theme.paper }, pressed ? s.pressed : null]}
          >
            <Text allowFontScaling={false} style={[s.btnText, { color: theme.ink }]}>{t('confirmYes')}</Text>
          </Pressable>
        </View>
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  text: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  btn: {
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.35)',
    borderRadius: 999,
    paddingVertical: 4,
    paddingHorizontal: 14,
  },
  solid: { borderColor: 'transparent' },
  btnText: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.72 },
});
