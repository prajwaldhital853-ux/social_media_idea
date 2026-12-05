import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useApp } from '../lib/AppContext';

// The opening paints in the brand's own charcoal whatever palette the reader chose,
// the way the site's `.boot-splash` does: the lockup is red on charcoal, and a white
// page behind it would take the outline away. `app.json` gives the operating
// system's sheet the same colour, so no frame between them shows a seam.
const CHARCOAL = '#101114';
const MARK_RED = '#E40104';
const MARK_AMBER = '#FDA041';
const CHALK = '#F2F3F4';

// The site's own lockup, the very file `/exposing-logo-dark.png` serves, at the
// height `BrandLogo` gives it on the sign-in pages.
const LOGO = require('../assets/logo-dark.png');
const LOGO_H = 64;
const LOGO_W = Math.round(LOGO_H * (1200 / 544));

const DOT_COLORS = [MARK_RED, MARK_AMBER, CHALK, MARK_AMBER, MARK_RED];
const DOT_EACH = 0.13;

/**
 * The i of the wordmark, measured off the png: a white disc 44px across at x 846..889
 * and y 278..322 of a 1200x544 sheet. `contain` fits the sheet by its width, so the same
 * factor carries both axes, and the leftover sliver of height is what `contain` centres.
 */
const SOCKET = { x: 867.5, y: 300, d: 44 };
const FIT = Math.min(LOGO_W / 1200, LOGO_H / 544);
const DOT_X = SOCKET.x * FIT;
const DOT_Y = SOCKET.y * FIT + (LOGO_H - 544 * FIT) / 2;
const DOT_D = SOCKET.d * FIT;

const RISE_AT = 120;
const RISE = 620;
const DROP_AT = 760;
const DROP_FALL = 330;
const WAVE_AT = 900;
const MIN_HOLD = 2450;
const FADE = 320;
const WATCHDOG = 6500;

// The handover is timed here and nowhere else: the operating system's sheet has to
// stay up until this one has painted, or the phone shows a bare window for a frame.
SplashScreen.preventAutoHideAsync().catch(() => { /* no native sheet to hold */ });

/**
 * The app's opening: the site's lockup rises into place, five dots wave under it for
 * as long as the first page takes, and the sheet fades to the feed it was covering.
 *
 * It covers the app rather than replacing it: the screens mount behind it and the
 * handover is a fade, so nothing waits on this and nothing is drawn twice.
 */
export default function BootSplash() {
  const { booted } = useApp();
  const [gone, setGone] = useState(false);

  const began = useRef(Date.now());
  const closing = useRef(false);
  const sheet = useRef(new Animated.Value(1)).current;
  const mark = useRef(new Animated.Value(0)).current;
  const wave = useRef(new Animated.Value(0)).current;
  const fall = useRef(new Animated.Value(0)).current;

  // The operating system's sheet holds the frame until this one has painted a
  // frame of its own, so the two never overlap and no black line ever shows.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      SplashScreen.hideAsync().catch(() => { /* already handed over */ });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const run = Animated.sequence([
      Animated.delay(RISE_AT),
      Animated.timing(mark, { toValue: 1, duration: RISE, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]);
    // The i is the last thing the lockup gets. It falls the way anything falls, which is
    // the opposite of the rise above it, and gives one short bounce where it lands so the
    // wordmark ends as the wordmark rather than as a picture with a dot pasted on it.
    const drop = Animated.sequence([
      Animated.delay(DROP_AT),
      Animated.timing(fall, { toValue: 1, duration: DROP_FALL, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(fall, { toValue: 0.78, duration: 95, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(fall, { toValue: 1, duration: 115, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]);
    // The wave is the wait. It starts once the lockup has settled and keeps going
    // until the sheet is gone, so a slow first page reads as loading rather than as
    // a frozen animation.
    const waiter = Animated.sequence([
      Animated.delay(WAVE_AT),
      Animated.loop(Animated.timing(wave, { toValue: 1, duration: 1150, easing: Easing.linear, useNativeDriver: true })),
    ]);
    run.start();
    drop.start();
    waiter.start();
    return () => {
      run.stop();
      drop.stop();
      waiter.stop();
    };
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(sheet, { toValue: 0, duration: FADE, easing: Easing.in(Easing.quad), useNativeDriver: true })
      .start(({ finished }) => {
        if (finished) setGone(true);
      });
  };

  // Booted, or beaten: a page that never finished reading its session must not be
  // locked behind its own opening.
  useEffect(() => {
    if (!booted) return undefined;
    const left = Math.max(0, MIN_HOLD - (Date.now() - began.current));
    const timer = setTimeout(close, left);
    return () => clearTimeout(timer);
  }, [booted]);

  useEffect(() => {
    const timer = setTimeout(close, WATCHDOG);
    return () => clearTimeout(timer);
  }, []);

  if (gone) return null;

  return (
    <Animated.View pointerEvents="none" style={[st.sheet, { opacity: sheet }]}>
      <View style={st.stage}>
        <Animated.View
          style={{
            opacity: mark,
            transform: [
              { scale: mark.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) },
              { translateY: mark.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
            ],
          }}
        >
          <View style={{ width: LOGO_W, height: LOGO_H }}>
            <Image source={LOGO} style={{ width: LOGO_W, height: LOGO_H }} resizeMode="contain" />
            {/* The dot the file already paints stands down while this one arrives: two of
                them on the glass at once is what would give the trick away. The patch is
                the sheet's own charcoal, so over the gap above the i's stem it disappears. */}
            <View
              style={[
                st.socket,
                {
                  width: DOT_D + 1.8,
                  height: DOT_D + 1.8,
                  borderRadius: (DOT_D + 1.8) / 2,
                  left: DOT_X - (DOT_D + 1.8) / 2,
                  top: DOT_Y - (DOT_D + 1.8) / 2,
                },
              ]}
            />
            <Animated.View
              style={[
                st.iDot,
                {
                  width: DOT_D,
                  height: DOT_D,
                  borderRadius: DOT_D / 2,
                  left: DOT_X - DOT_D / 2,
                  top: DOT_Y - DOT_D / 2,
                  opacity: fall.interpolate({ inputRange: [0, 0.22, 1], outputRange: [0, 1, 1] }),
                  transform: [{ translateY: fall.interpolate({ inputRange: [0, 0.78, 1], outputRange: [-40, -3.3, 0] }) }],
                },
              ]}
            />
          </View>
        </Animated.View>

        <View style={st.dots}>
          {DOT_COLORS.map((color, i) => {
            const start = i * DOT_EACH + 0.001;
            const at = [0, start, start + 0.13, start + 0.42, 1];
            return (
              <Animated.View
                key={color + i}
                style={[
                  st.dot,
                  {
                    backgroundColor: color,
                    opacity: wave.interpolate({ inputRange: at, outputRange: [0.2, 0.2, 1, 0.2, 0.2] }),
                    transform: [{ translateY: wave.interpolate({ inputRange: at, outputRange: [0, 0, -6, 0, 0] }) }],
                  },
                ]}
              />
            );
          })}
        </View>
      </View>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  sheet: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: CHARCOAL,
    zIndex: 20,
  },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  socket: { position: 'absolute', backgroundColor: CHARCOAL },
  iDot: { position: 'absolute', backgroundColor: '#FFFFFF' },
  dots: { flexDirection: 'row', marginTop: 22 },
  dot: { width: 9, height: 9, borderRadius: 5, marginHorizontal: 5 },
});
