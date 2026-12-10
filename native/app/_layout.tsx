import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, Linking, StyleSheet, View } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import { AppProvider, useApp } from '../lib/AppContext';
import BootSplash from '../components/BootSplash';
import BotCheckHost from '../lib/BotCheckHost';
import { ConfirmProvider } from '../lib/ConfirmHost';
import { ErrorBoundary, noteRoute } from '../lib/ErrorGuard';
import { ShareProvider } from '../lib/ShareHost';
import { claimGoogleHandoff, handoffNonceOf, readGoogleHandoff, type GoogleHandoff } from '../lib/google';
import { readLandedOn, useNotes } from '../lib/notifications';
import { syncBadge, watchTaps } from '../lib/push';

/**
 * The end of the Google round trip. The app cannot hold a Google credential, so the
 * browser signs the member in on the site and the seat comes back on this app's own link.
 *
 * It is a host and not a screen because the app is in one of three shapes when that link
 * lands: still open behind the browser, cold-started by it, or still reading its own
 * session. A route only exists in the first two, and a waiting screen only answers in the
 * last one. This sits beside the navigator, takes the link whenever it arrives, and hands
 * the reader to the feed once the seat is kept.
 */
function GoogleHandoffHost() {
  const router = useRouter();
  const { booted, adoptGoogle } = useApp();
  const [pending, setPending] = useState<GoogleHandoff | null>(null);

  useEffect(() => {
    // Both halves run out of a link the phone fired, where nothing above this component is
    // left to catch. A handoff that cannot be read is not the end of the trip: the relay
    // parked the same seat with the server, so a link that carries a number this phone
    // could have minted claims it rather than throwing a finished sign-in away.
    const take = (raw?: string | null) => {
      void (async () => {
        const row = await readGoogleHandoff(raw || null);
        if (row) return row;
        const asked = handoffNonceOf(raw || null);
        if (!asked) return null;
        return claimGoogleHandoff(asked);
      })()
        .then(row => { if (row) setPending(row); })
        .catch(() => { /* the browser kept its own answer */ });
    };
    const sub = Linking.addEventListener('url', event => take(event.url));
    void Linking.getInitialURL()
      .then(take)
      .catch(() => { /* a launch that carried no link is the normal case */ });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!booted || !pending) return;
    const hand = pending;
    setPending(null);
    void adoptGoogle(hand).then(out => {
      if (out === 'signup' && hand.signup) {
        router.replace({ pathname: '/signup', params: hand.signup });
        return;
      }
      if (out === 'seat') router.replace('/feed');
    }).catch(() => { /* the seat was never handed over; the reader stays where they are */ });
  }, [booted, pending, adoptGoogle, router]);

  return null;
}

/**
 * A bell is read by the page it opened, not by the list that showed it. Each arrival
 * hands its route to the notification store, which stamps every unread row whose
 * landing that route is, so walking into a profile on purpose clears the follow bells
 * about it just as tapping one does.
 */
function NoteReader() {
  const path = usePathname();
  useEffect(() => {
    readLandedOn(path);
  }, [path]);
  return null;
}

/**
 * The phone's own bell, hung beside the reader that marks the tray. A card's tap has
 * to be answered from inside the navigator, which is where this sits: the route goes
 * to `router.push`, and the one notice this app does not carry goes to the site's
 * page, so a tap on a lock screen opens exactly what a tap in the list would have.
 *
 * The icon's number is the bar's number. Reading the tray is what empties it, so a
 * badge that outlived the rows it counted would be a lie on the home screen.
 */
function PushHost() {
  const router = useRouter();
  const { booted } = useApp();
  const notes = useNotes();
  const [tap, setTap] = useState('');

  useEffect(() => watchTaps({
    // Held, not pushed. A card tapped on a cold start is read before this app has any
    // screens at all: `booted` is still false, the Stack below has not been mounted, and a
    // push into a navigator that does not exist yet is dropped on the floor. The reader was
    // left on the opening with the page they asked for never arriving.
    open: path => setTap(path),
    web: url => { void Linking.openURL(url).catch(() => { /* the browser will say */ }); },
  }), []);

  useEffect(() => {
    if (!booted || !tap) return;
    setTap('');
    // A destination expo-router cannot match throws, and it throws from inside the phone's
    // own notification listener, which no boundary of this app stands over. The card has
    // already been read by the time this runs, so the feed is the honest place to arrive.
    try {
      router.push(tap);
    } catch {
      try {
        router.replace('/feed');
      } catch { /* nothing is left to try */ }
    }
  }, [booted, tap, router]);

  useEffect(() => {
    void syncBadge(notes.unread);
  }, [notes.unread]);
  return null;
}

/**
 * The palette veil, kept in its own component on purpose. A cross-fade used to live
 * beside the navigator and hold its own state, so every switch of theme handed the Stack
 * three new renders of every mounted screen before the page had even changed colour.
 * Here only this sheet re-renders, and the screens it covers are left alone.
 */
function PaletteVeil() {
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

  if (!shade) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: shade, opacity: veil }]}
    />
  );
}

function Screens() {
  const { booted, theme } = useApp();

  // One options object per palette, and a screen that is not on screen stops rendering:
  // the reels shelf, the marketplace grid and every feed card stay mounted behind the page
  // the reader is on, and a theme or language switch used to walk all of them each time.
  const options = useMemo(() => ({
    headerShown: false,
    freezeOnBlur: true,
    contentStyle: { backgroundColor: theme.paper },
  }), [theme.paper]);

  return (
    <View style={styles.root}>
      {/* The native splash holds the frame until the session has been read. */}
      {booted && (
        // The phone site paints its page in --paper, so the app does too: a black sheet
        // behind a light feed shows itself at the ends of the scroll and on every slide.
        <Stack screenOptions={options}>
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
          <Stack.Screen name="scheduled" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="problems" />
          <Stack.Screen name="u/[username]/index" />
          <Stack.Screen name="u/[username]/edit" />
          <Stack.Screen name="u/[username]/followers" />
          <Stack.Screen name="u/[username]/following" />
          <Stack.Screen name="create" />
          <Stack.Screen name="messages/index" options={{ animation: 'fade' }} />
          <Stack.Screen name="messages/[handle]" options={{ animation: 'slide_from_right' }} />
          {/* The wallet plates and the proof page. Coins are bought on the website, so the
              two payment doors are gone and one door out takes their place. */}
          <Stack.Screen name="wallet/index" />
          <Stack.Screen name="wallet/history" />
          <Stack.Screen name="wallet/requests" />
          <Stack.Screen name="wallet/pay" />
          <Stack.Screen name="wallet/promotions" />
          <Stack.Screen name="wallet/proof/[id]" />
        </Stack>
      )}
      <NoteReader />
      <PushHost />
      <GoogleHandoffHost />
      <PaletteVeil />
      <BootSplash />
      {/* Above the splash and the veil on purpose: a check that has to be seen is the top
          thing on the phone, whatever else was mid-flight when it was asked for. */}
      <BotCheckHost />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: 'transparent' },
});

/**
 * The seam the app cannot fall through.
 *
 * Everything below is mounted inside one boundary, so an error on a page costs that page
 * and not the process: the release build of React Native ends the app on any uncaught
 * error, which is what made the phone site's member say the app "closes by itself".
 *
 * The route is stamped here rather than inside the guarded tree because a page that has
 * already failed stops reporting, and the note has to say where it happened.
 */
function Guard({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  useEffect(() => {
    noteRoute(path);
  }, [path]);
  return (
    <ErrorBoundary resetKey={path} onEscape={() => router.replace('/feed')}>
      {children}
    </ErrorBoundary>
  );
}

export default function RootLayout() {
  return (
    <AppProvider>
      <Guard>
        {/* The site hangs its dialogs off the body, not off the row that opened them. */}
        <ShareProvider>
          <ConfirmProvider>
            <Screens />
          </ConfirmProvider>
        </ShareProvider>
      </Guard>
    </AppProvider>
  );
}
