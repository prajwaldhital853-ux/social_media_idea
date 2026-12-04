import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Svg, { Circle, Path } from 'react-native-svg';
import { useApp } from '../lib/AppContext';

// The opening paints in the brand's own charcoal whatever palette the reader chose,
// the way the site's `.boot-splash` does: the mark is red on charcoal, and a white
// page behind it would take the outline away. `app.json` gives the operating
// system's sheet the same colour, so no frame between them shows a seam.
const CHARCOAL = '#101114';
const MARK_RED = '#E40104';
const MARK_AMBER = '#FDA041';
const CHALK = '#F2F3F4';

const BODY = 'M4 12c0-1.1.9-2 2-2h3l2-3h10l2 3h3c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H6c-1.1 0-2-.9-2-2V12z';
const LENS = 'M10.6 17c1.6-2.6 3.4-3.9 5.4-3.9s3.8 1.3 5.4 3.9c-1.6 2.6-3.4 3.9-5.4 3.9s-3.8-1.3-5.4-3.9z';

const MARK_BOX = 112;
// The outline is ~79.7 user units long, and a dash of 84 with the offset at 84
// leaves the whole of it inside the gap. Longer than the path is the point: a
// shorter dash would close the loop with a seam still showing at the corner.
const DASH = 84;
const DRAW = 760;

const LETTERS = 'Exposing'.split('');
const FONT = 34;
const LINE = 42;
// The room the tittle falls through. It lives inside the letter's own box because
// Android clips a child that leaves its parent, and a dot drawn outside would simply
// never be seen on the phones this app ships to.
const FLIGHT = 54;
const TITTLE = 7;

const DOT_COLORS = [MARK_RED, MARK_AMBER, CHALK, MARK_AMBER, MARK_RED];
const DOT_EACH = 0.13;

const DRAW_AT = 140;
const LENS_AT = 620;
const SWEEP_AT = 880;
const WORD_AT = 900;
const LETTER_EACH = 55;
const LETTER_RUN = 340;
const WAVE_AT = 1180;
const TITTLE_AT = 1560;
const TITTLE_RUN = 640;
const MIN_HOLD = 2450;
const FADE = 320;
const WATCHDOG = 6500;

// The handover is timed here and nowhere else: the operating system's sheet has to
// stay up until this one has painted, or the phone shows a bare window for a frame.
SplashScreen.preventAutoHideAsync().catch(() => { /* no native sheet to hold */ });

/**
 * The camera body, traced.
 *
 * This one piece runs on the JS thread on purpose: a stroke cannot be moved by the
 * native driver, and it is the only thing happening at 0.7 seconds. The rest of the
 * opening is native so it keeps its frames while the session is read underneath.
 */
function CameraMark({ drawing }: { drawing: boolean }) {
  const [trace, setTrace] = useState(DASH);

  useEffect(() => {
    if (!drawing) return undefined;
    const began = Date.now();
    let frame = 0;
    const step = () => {
      const at = Math.min(1, (Date.now() - began) / DRAW);
      setTrace(DASH * (1 - Easing.out(Easing.cubic)(at)));
      if (at < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [drawing]);

  return (
    <Svg width={MARK_BOX} height={MARK_BOX} viewBox="0 0 32 32">
      <Path
        d={BODY}
        fill="none"
        stroke={MARK_RED}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={`${DASH} ${DASH}`}
        strokeDashoffset={trace}
      />
    </Svg>
  );
}

/**
 * The app's opening: the camera line draws itself, the lens snaps in behind it, a
 * shutter travels the body, the word rises, and the dot of the "i" falls from above
 * and lands in the gap left for it. Five dots then wave under the word for as long
 * as the first page takes, and the sheet fades to the feed it was covering.
 *
 * It covers the app rather than replacing it: the screens mount behind it and the
 * handover is a fade, so nothing waits on this and nothing is drawn twice.
 */
export default function BootSplash() {
  const { booted } = useApp();
  const [gone, setGone] = useState(false);
  const [drawing, setDrawing] = useState(false);

  const began = useRef(Date.now());
  const closing = useRef(false);
  const sheet = useRef(new Animated.Value(1)).current;
  const mark = useRef(new Animated.Value(0)).current;
  const lens = useRef(new Animated.Value(0)).current;
  const sweep = useRef(new Animated.Value(0)).current;
  const tittle = useRef(new Animated.Value(0)).current;
  const wave = useRef(new Animated.Value(0)).current;
  const rise = useRef(LETTERS.map(() => new Animated.Value(0))).current;

  // The operating system's sheet holds the frame until this one has painted a
  // frame of its own, so the two never overlap and no black line ever shows.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      SplashScreen.hideAsync().catch(() => { /* already handed over */ });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDrawing(true), DRAW_AT);
    const run = Animated.parallel([
      Animated.sequence([
        Animated.delay(60),
        Animated.timing(mark, { toValue: 1, duration: DRAW, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      ]),
      Animated.sequence([
        Animated.delay(LENS_AT),
        Animated.timing(lens, { toValue: 1, duration: 340, easing: Easing.out(Easing.back(1.8)), useNativeDriver: true }),
      ]),
      Animated.sequence([
        Animated.delay(SWEEP_AT),
        Animated.timing(sweep, { toValue: 1, duration: 460, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
      Animated.sequence([
        Animated.delay(WORD_AT),
        Animated.stagger(LETTER_EACH, LETTERS.map((_, i) => (
          Animated.timing(rise[i], {
            toValue: 1,
            duration: LETTER_RUN,
            easing: Easing.out(Easing.back(1.6)),
            useNativeDriver: true,
          })
        ))),
      ]),
      Animated.sequence([
        Animated.delay(TITTLE_AT),
        Animated.timing(tittle, { toValue: 1, duration: TITTLE_RUN, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    ]);
    // The wave is the wait. It starts before the word has settled and keeps going
    // until the sheet is gone, so a slow first page reads as loading rather than as
    // a frozen animation.
    const waiter = Animated.sequence([
      Animated.delay(WAVE_AT),
      Animated.loop(Animated.timing(wave, { toValue: 1, duration: 1150, easing: Easing.linear, useNativeDriver: true })),
    ]);
    run.start();
    waiter.start();
    return () => {
      clearTimeout(timer);
      run.stop();
      waiter.stop();
    };
  }, []);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Animated.parallel([
      Animated.timing(sheet, { toValue: 0, duration: FADE, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.timing(lens, { toValue: 0.4, duration: FADE, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(({ finished }) => {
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
          style={[
            st.mark,
            {
              opacity: mark,
              transform: [{ scale: mark.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }],
            },
          ]}
        >
          <CameraMark drawing={drawing} />
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: lens,
                transform: [{ scale: lens.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }],
              },
            ]}
          >
            <Svg width={MARK_BOX} height={MARK_BOX} viewBox="0 0 32 32">
              <Circle cx={16} cy={17} r={5.4} fill={CHARCOAL} />
              <Path d={LENS} fill={MARK_AMBER} />
              <Circle cx={16} cy={17} r={1.9} fill={CHARCOAL} />
            </Svg>
          </Animated.View>
          <Animated.View
            style={[
              st.shutter,
              {
                opacity: sweep.interpolate({ inputRange: [0, 0.18, 0.82, 1], outputRange: [0, 0.85, 0.85, 0] }),
                transform: [{ translateY: sweep.interpolate({ inputRange: [0, 1], outputRange: [4, MARK_BOX - 8] }) }],
              },
            ]}
          />
        </Animated.View>

        <View style={st.word}>
          {LETTERS.map((ch, i) => {
            const dotted = ch === 'i';
            const value = rise[i];
            return (
              <Animated.View
                key={`${ch}${i}`}
                style={[
                  st.slot,
                  dotted && st.tall,
                  {
                    opacity: value,
                    transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
                  },
                ]}
              >
                <Text allowFontScaling={false} style={[st.letter, i === 0 && st.lead]}>
                  {dotted ? 'ı' : ch}
                </Text>
                {dotted && (
                  <Animated.View
                    style={[
                      st.tittle,
                      {
                        opacity: tittle.interpolate({ inputRange: [0, 0.1, 1], outputRange: [0, 1, 1] }),
                        transform: [
                          // It falls, sinks a hair into the stem, hops and settles.
                          { translateY: tittle.interpolate({ inputRange: [0, 0.62, 0.79, 1], outputRange: [-FLIGHT + 6, 3, -9, 0] }) },
                          { scale: tittle.interpolate({ inputRange: [0, 0.62, 0.78, 1], outputRange: [0.68, 1.18, 0.86, 1] }) },
                        ],
                      },
                    ]}
                  />
                )}
              </Animated.View>
            );
          })}
        </View>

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
  mark: { width: MARK_BOX, height: MARK_BOX },
  // The exposure: a line of the accent travelling down the body once the outline is
  // closed, which is what the shutter of a camera actually does.
  shutter: {
    position: 'absolute',
    left: MARK_BOX * 0.16,
    width: MARK_BOX * 0.68,
    height: 2,
    borderRadius: 1,
    backgroundColor: MARK_AMBER,
  },
  // The row carries FLIGHT of empty space above the "i" for the tittle to fall
  // through, and the negative margin takes that space back out of the gap so the
  // word still sits where it would have without it.
  word: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: -FLIGHT + 12,
  },
  slot: { height: LINE, alignItems: 'center' },
  tall: { height: LINE + FLIGHT, justifyContent: 'flex-end' },
  letter: { fontSize: FONT, lineHeight: LINE, fontWeight: '800', color: CHALK, letterSpacing: 0.4 },
  lead: { color: MARK_RED },
  tittle: {
    position: 'absolute',
    top: FLIGHT + 2,
    left: '50%',
    marginLeft: -TITTLE / 2,
    width: TITTLE,
    height: TITTLE,
    borderRadius: TITTLE / 2,
    backgroundColor: MARK_AMBER,
  },
  dots: { flexDirection: 'row', marginTop: 18 },
  dot: { width: 9, height: 9, borderRadius: 5, marginHorizontal: 5 },
});
