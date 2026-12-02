import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../../lib/AppContext';
import { clearToast, useChatStore } from '../../lib/chatStore';

interface Props {
  /** How far the keyboard has taken off the foot of the screen. */
  offset?: number;
}

/**
 * The site's own toast: one small dark pill carrying the sentence the server
 * wrote, gone after a beat. Nothing on this screen asks through the platform dialog.
 */
export default function ChatToast({ offset = 0 }: Props) {
  const { theme } = useApp();
  const { toast } = useChatStore();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!toast) return undefined;
    Animated.timing(rise, { toValue: 1, duration: 180, useNativeDriver: false }).start();
    const timer = setTimeout(() => clearToast(toast.id), 2600);
    return () => clearTimeout(timer);
  }, [toast?.id]);

  if (!toast) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.box,
        {
          bottom: 18 + offset,
          backgroundColor: theme.ink,
          opacity: rise,
          transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
        },
      ]}
    >
      <Text allowFontScaling={false} style={[styles.text, { color: theme.paper }]} numberOfLines={3}>
        {toast.text}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: {
    position: 'absolute',
    left: 10,
    right: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    zIndex: 1700,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  text: { fontSize: 13, fontWeight: '500', lineHeight: 18, textAlign: 'left' },
});
