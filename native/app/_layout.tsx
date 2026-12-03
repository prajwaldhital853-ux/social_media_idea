import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';
import { ConfirmProvider } from '../lib/ConfirmHost';
import { ShareProvider } from '../lib/ShareHost';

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
    // A light veil, crossed quickly. Reading the page through a near-opaque sheet for a
    // quarter of a second is what made the switch feel heavy; the colours do the change,
    // this only hides the frame where they snap.
    veil.setValue(0.35);
    const run = Animated.timing(veil, {
      toValue: 0,
      duration: 180,
      easing: Easing.out(Easing.quad),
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
          {/* `.reels-frame` is the black the shelf sits in, so the route behind it is too. */}
          <Stack.Screen name="video" options={{ contentStyle: { backgroundColor: '#000000' } }} />
          <Stack.Screen name="post/[id]" />
          {/* Search is a focused page like /explore: no bars over it, the keyboard up. */}
          <Stack.Screen name="search" />
          <Stack.Screen name="marketplace/index" />
          <Stack.Screen name="marketplace/[id]" />
          <Stack.Screen name="saved" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="u/[username]/index" />
          <Stack.Screen name="u/[username]/edit" />
          <Stack.Screen name="u/[username]/followers" />
          <Stack.Screen name="u/[username]/following" />
          <Stack.Screen name="create" />
          <Stack.Screen name="messages/index" options={{ animation: 'fade' }} />
          <Stack.Screen name="messages/[handle]" options={{ animation: 'slide_from_right' }} />
          {/* The six wallet pages and the proof page, one plate each under the same shell. */}
          <Stack.Screen name="wallet/index" />
          <Stack.Screen name="wallet/history" />
          <Stack.Screen name="wallet/requests" />
          <Stack.Screen name="wallet/bank" />
          <Stack.Screen name="wallet/qr" />
          <Stack.Screen name="wallet/promotions" />
          <Stack.Screen name="wallet/proof/[id]" />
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
      {/* The site hangs its dialogs off the body, not off the row that opened them. */}
      <ShareProvider>
        <ConfirmProvider>
          <Screens />
        </ConfirmProvider>
      </ShareProvider>
    </AppProvider>
  );
}
