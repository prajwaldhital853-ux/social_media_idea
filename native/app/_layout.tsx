import { Stack } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';

function Screens() {
  const { booted, theme } = useApp();
  // The native splash holds the frame until the session has been read.
  if (!booted) return null;
  return (
    // The phone site paints its page in --paper, so the app does too: a black sheet
    // behind a light feed shows itself at the ends of the scroll and on every slide.
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.paper } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="signup" />
      <Stack.Screen name="forgot" />
      <Stack.Screen name="feed" />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AppProvider>
      <Screens />
    </AppProvider>
  );
}
