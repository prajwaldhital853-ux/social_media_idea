import { Stack } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';

function Screens() {
  const { booted } = useApp();
  // The native splash holds the frame until the session has been read.
  if (!booted) return null;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#000000' } }}>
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
