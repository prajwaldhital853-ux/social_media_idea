import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useApp } from '../../lib/AppContext';
import { dark as theme } from '../../lib/theme';

/**
 * Where the browser's link lands.
 *
 * `GoogleHandoffHost` takes the seat off the link itself, so this screen only has to
 * exist and say what is happening: without a route for `auth/handoff` the navigator
 * answers the address with its own "page could not be found".
 */
export default function GoogleHandoffScreen() {
  const { booted, me } = useApp();
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (me) router.replace('/feed');
  }, [me, router]);

  // A link that carried nothing this app could use must not leave a spinner on
  // screen for ever.
  useEffect(() => {
    if (!booted || me) return undefined;
    timer.current = setTimeout(() => setGaveUp(true), 4000);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [booted, me]);

  useEffect(() => {
    if (gaveUp) router.replace('/');
  }, [gaveUp, router]);

  return (
    <View style={s.screen}>
      {gaveUp ? null : <ActivityIndicator color={theme.brand} />}
      <Text style={s.text}>
        {gaveUp ? 'That sign-in link had nothing in it. Taking you back to sign in.' : 'Finishing your Google sign-in…'}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: theme.paper },
  text: { fontSize: 14, color: theme.muted, textAlign: 'center' },
});
