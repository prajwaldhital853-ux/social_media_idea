import { Stack } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';

function Screens() {
  const { booted } = useApp();
  // The native splash holds the frame until the session has been read.
  if (!booted) return null;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#101114' } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="feed" />
      <Stack.Screen name="messages/index" options={{ animation: 'fade' }} />
      <Stack.Screen name="messages/[handle]" options={{ animation: 'slide_from_right' }} />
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
