import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';

function Screens() {
  const { booted, theme } = useApp();
  const veil = useRef(new Animated.Value(0)).current;
  const [shade, setShade] = useState<string | null>(null);
  const seen = useRef<string | null>(null);

  // The site hands the page from one palette to the other because every surface
  // there carries its own background transition. React Native colours snap, so the
  // change is dissolved instead: the sheet the reader was looking at fades out over
  // the one they are landing on, at the 240ms the site's chrome takes.
  useEffect(() => {
    if (!booted) {
      seen.current = theme.paper;
      return undefined;
    }
    const from = seen.current;
    seen.current = theme.paper;
    if (from === null || from === theme.paper) return undefined;
    setShade(from);
    // Not quite opaque: the cards keep a whisper of their new ground so the page
    // never goes flat-coloured for a frame on the way through.
    veil.setValue(0.86);
    const run = Animated.timing(veil, {
      toValue: 0,
      duration: 240,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    });
    run.start(({ finished }) => { if (finished) setShade(null); });
    return () => run.stop();
  }, [booted, theme.paper, veil]);

  return (
    <View style={styles.root}>
      {/* The native splash holds the frame until the session has been read. */}
      {booted && (
        // The phone site paints its page in --paper, so the app does too: a black sheet
        // behind a light feed shows itself at the ends of the scroll and on every slide.
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.paper } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="signup" />
          <Stack.Screen name="forgot" />
          <Stack.Screen name="feed" />
        </Stack>
      )}
      {!!shade && (
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: shade, opacity: veil }]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
});

export default function RootLayout() {
  return (
    <AppProvider>
      <Screens />
    </AppProvider>
  );
}
