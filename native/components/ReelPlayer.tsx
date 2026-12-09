import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { claimVoice, hushExcept, quiet, releaseVoice, speak } from '../lib/mediaVoice';

/**
 * The clip inside a reel, ported from components/AutoVideo.tsx at the phone sizes:
 * the slide on screen plays and every other one waits, a tap is the pause, a double
 * tap in the same half is ten seconds back or forward, a hold opens the menu, and the
 * bar along the foot is the scrub.
 *
 * The browser's half of the original is gone on purpose. A web page may only start a
 * clip with the sound off until it is handed a gesture, which is why AutoVideo carries
 * a `needGesture` fallback; a phone's own player answers for itself, so the clip here
 * starts as it was written to be heard.
 *
 * The picture is never cropped or zoomed to fill the slide: a clip plays at the shape
 * it was uploaded in and the slide's own black stands as the bands above and below it.
 */

interface Props {
  src: string;
  /** The length the upload recorded, so the bar has a span before the clip speaks. */
  duration?: number;
  /** Whether this is the slide the reader is looking at. */
  active: boolean;
  /**
   * Whether this slide is close enough to the one on screen to keep its clip loaded.
   * False gives the bytes, the decoder and the surface back to the phone; true again
   * opens the clip afresh. Absent means close (this is the only slide).
   */
  warm?: boolean;
  /** Playback speed. Absent means 1x, and a change lands on a clip already running. */
  rate?: number;
  /** A hold on the surface, used for the reel menu. Suppresses the play toggle. */
  onLongPress?: () => void;
  /**
   * A tap on the picture, told to the page as well as used for the play toggle. The
   * site watches `document` for this and drops the reel menu on any press that is not
   * inside it; a phone only presses what is under its finger, so the slide says so.
   */
  onSurfaceTap?: () => void;
  /** True while the decoder has run dry, so the page can cover it with a skeleton. */
  onBuffering?: (waiting: boolean) => void;
}

type Zone = 'left' | 'right';

export default function ReelPlayer({
  src, duration, active, warm = true, rate = 1, onLongPress, onSurfaceTap, onBuffering,
}: Props) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(src, p => {
    p.loop = true;
    // The foot bar is read at arm's length; a tick twice a second keeps it honest at
    // half the redraws of the old quarter-second, and every tick is a render of the
    // slide the player sits in.
    p.timeUpdateEventInterval = 0.5;
    // The clip under the thumb has to start the moment it is asked to. Left at their
    // defaults the players hold a new clip back until it holds seconds of picture, which
    // is the pause between one reel and the next, and a phone keeps filling a paused
    // neighbour's buffer so the swipe after it has nothing left to wait for. Twenty
    // seconds of runway is still a whole swipe of head start; thirty was filling the
    // phone's memory with five players' worth of 1080p and the shelf dying on the
    // third or fourth swipe.
    p.bufferOptions = {
      preferredForwardBufferDuration: 20,
      minBufferForPlayback: 0.5,
      waitsToMinimizeStalling: false,
    };
  });
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(duration || 0);
  const [flash, setFlash] = useState<'play' | 'pause' | null>(null);
  const [badge, setBadge] = useState<Zone | null>(null);
  // A clip whose bytes will not arrive (a file the last deploy left behind) is said out
  // loud instead of left as a black slide that spins forever.
  const [failed, setFailed] = useState(false);
  // Whether this address has already been asked a second time on its own. A clip that
  // errored is a clip whose bytes did not arrive, and the slide cannot tell a file that is
  // gone from a socket the phone dropped while it was still waking up — which is exactly
  // what the first run after an install looks like from the inside. One silent re-ask is
  // what a member would do by hand; two is a loop.
  const askedAgain = useRef(false);
  // Whether this slide's bytes have been handed back to the phone. A reel shelf that kept
  // every mounted slide's clip loaded died on its third or fourth swipe: five players of
  // 1080p buffers, decoders and fullscreen surfaces outran what Android grants one app.
  // Only the slide on screen and its neighbours hold anything now.
  const unloaded = useRef(false);
  const box = useRef({ w: 0, h: 0 });
  const userPaused = useRef(false);
  const held = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ t: number; zone: Zone } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const badgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reveal = useRef(new Animated.Value(0)).current;
  const badgeRise = useRef(new Animated.Value(0)).current;
  // The page hands one handler per slide, but a re-render of the page must not
  // tear the listener down and put it back on the wire mid-playback.
  const buffering = useRef(onBuffering);
  buffering.current = onBuffering;

  // The clip is on the shelf's voice only while this slide is mounted, and it is off it,
  // paused, the moment the slide is gone.
  useEffect(() => {
    claimVoice(player);
    return () => releaseVoice(player);
  }, [player]);

  /**
   * Whether this slide would be running right now, read by the screen's own events.
   * A stack leaves the screen it pushed past mounted, so walking to Home keeps the reel
   * on the page and on the air; the blur event is the only hand that reaches it, since
   * the frozen screen is not re-rendered to be told otherwise.
   */
  const want = useRef(false);
  want.current = active && !failed && !userPaused.current;
  /**
   * Whether the screen holding this slide is the one the reader is on, and whether the app
   * is in front of them at all. `freezeOnBlur` keeps a left-behind slide mounted and stops
   * it re-rendering, which also means its subscriptions keep answering: an app coming back
   * to the foreground used to hand the voice to a reel three screens deep, and nothing on
   * the page the reader actually reached had any reason to take it back. That is the sound
   * that follows them everywhere and only dies when the app is closed.
   */
  const onScreen = useRef(true);
  const inFront = useRef(true);
  const nav = useNavigation();

  useEffect(() => {
    // Same ask as the card's tile: a slide built while its page was already behind another
    // never hears the `blur` that would have said so, because the listeners attach after the
    // event they were waiting for.
    onScreen.current = nav.isFocused();
    const away = nav.addListener('blur', () => {
      onScreen.current = false;
      quiet(player);
    });
    const back = nav.addListener('focus', () => {
      onScreen.current = true;
      if (!want.current) return;
      hushExcept(player);
      speak(player);
    });
    return () => {
      try {
        away();
        back();
      } catch { /* the navigator is already torn down */ }
    };
  }, [nav, player]);

  /**
   * The phone's own version of a tab sent to the back. Android lets the decoder run on
   * while the app is not in front, so the reader hears the reel they walked away from, and
   * comes back to a clip that has run on past the slide under their thumb. The clip stops
   * with the app and takes up at the second it left off, so the one they were watching is
   * still the one they watch. A clip the reader stopped themselves stays stopped, and so
   * does one whose screen they left: only the shelf under their eyes is asked again.
   */
  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      inFront.current = next === 'active';
      // Leaving the app can take the decoder back before this callback runs, and a throw
      // inside a native event nobody is standing over is the screen going out.
      if (!inFront.current) quiet(player);
      else if (want.current && onScreen.current) {
        hushExcept(player);
        speak(player);
      }
    });
    return () => sub.remove();
  }, [player]);

  /**
   * Only the slide on screen and its neighbours hold a clip. A slide further away hands
   * the bytes, the decoder and the fullscreen surface back to the phone and stands as
   * black until the shelf brings it near again; the reader never sees that, because a
   * slide more than one step off screen is already out of sight. Re-warming opens the
   * clip afresh, the same ask a tap makes of a failed one. Declared before the voice
   * effect so a clip is back on the wire before anything asks it to speak.
   */
  useEffect(() => {
    if (warm) {
      if (unloaded.current) {
        unloaded.current = false;
        askedAgain.current = false;
        player.replace(src);
      }
      return;
    }
    quiet(player);
    unloaded.current = true;
    player.replace(null);
  }, [warm, player, src]);

  // The reel on screen is the reel being watched, and it is the only one with a voice.
  // A clip the reader stopped themselves stays stopped when they scroll back to it.
  useEffect(() => {
    if (active && !unloaded.current && onScreen.current && inFront.current && !failed && !userPaused.current) {
      hushExcept(player);
      speak(player);
    } else {
      quiet(player);
    }
  }, [active, failed, player]);

  // A rate chosen on one reel is the shelf's rate, so it lands on a clip that is
  // already running rather than only on the next one to start.
  useEffect(() => {
    player.playbackRate = rate || 1;
  }, [rate, player]);

  useEffect(() => { player.muted = muted; }, [muted, player]);

  useEffect(() => {
    const status = player.addListener('statusChange', e => {
      buffering.current?.(e.status === 'loading');
      if (e.status === 'error') {
        // A slide that has handed its clip back holds no bytes to error about, and a
        // re-ask here would load them right back behind the shelf's back.
        if (unloaded.current) return;
        if (!askedAgain.current) {
          // Ask the same address again before saying anything about it. `play` on a source
          // the player gave up on does nothing, so the clip is opened afresh.
          askedAgain.current = true;
          player.replace(src);
          return;
        }
        setFailed(true);
        // The skeleton is lifted; the slide says what is wrong with it instead.
        buffering.current?.(false);
      }
    });
    const load = player.addListener('sourceLoad', e => {
      askedAgain.current = false;
      setFailed(false);
      setTotal(e.duration || duration || 0);
      setCurrent(0);
    });
    const playingChange = player.addListener('playingChange', e => setPlaying(e.isPlaying));
    const time = player.addListener('timeUpdate', e => setCurrent(e.currentTime));
    return () => {
      // These run in the commit that takes the slide down, and a released player has
      // nothing left to unsubscribe.
      try {
        status.remove();
        load.remove();
        playingChange.remove();
        time.remove();
      } catch { /* the player is already back with the phone */ }
    };
  }, [player, duration, src]);

  useEffect(() => () => {
    if (tapTimer.current) clearTimeout(tapTimer.current);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
  }, []);

  const showFlash = useCallback((kind: 'play' | 'pause') => {
    setFlash(kind);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    reveal.setValue(0);
    Animated.sequence([
      Animated.timing(reveal, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(reveal, { toValue: 0, duration: 480, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
    flashTimer.current = setTimeout(() => setFlash(null), 620);
  }, [reveal]);

  /**
   * Opens the clip's address again.
   *
   * This is the whole of what the slide's "tap to try it again" promises: a player that has
   * errored holds a source it will not read a second time, so `play` alone is a button that
   * does nothing.
   */
  const reopen = useCallback(() => {
    askedAgain.current = false;
    setFailed(false);
    player.replace(src);
  }, [player, src]);

  const togglePlay = useCallback(() => {
    if (player.playing) {
      userPaused.current = true;
      player.pause();
      showFlash('pause');
    } else {
      userPaused.current = false;
      if (failed) {
        reopen();
        showFlash('play');
        return;
      }
      setFailed(false);
      hushExcept(player);
      player.play();
      showFlash('play');
    }
  }, [failed, player, reopen, showFlash]);

  const doSeek = useCallback((zone: Zone) => {
    const span = player.duration || total || 0;
    const next = Math.max(0, Math.min(span, player.currentTime + (zone === 'left' ? -10 : 10)));
    player.currentTime = next;
    setCurrent(next);
    setBadge(zone);
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
    badgeRise.setValue(0);
    Animated.sequence([
      Animated.timing(badgeRise, { toValue: 1, duration: 120, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(badgeRise, { toValue: 0, duration: 240, delay: 400, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
    badgeTimer.current = setTimeout(() => setBadge(null), 760);
  }, [player, total, badgeRise]);

  /**
   * One tap waits 280ms to see whether a second lands in the same half of the
   * picture; if it does, the clip jumps ten seconds instead of pausing.
   */
  const onTap = useCallback((event: { nativeEvent: { locationX: number } }) => {
    if (held.current) { held.current = false; return; }
    const width = box.current.w;
    if (!width) return;
    onSurfaceTap?.();
    const zone: Zone = event.nativeEvent.locationX < width / 2 ? 'left' : 'right';
    const now = Date.now();
    if (lastTap.current && now - lastTap.current.t < 320 && lastTap.current.zone === zone) {
      if (tapTimer.current) clearTimeout(tapTimer.current);
      lastTap.current = null;
      doSeek(zone);
      return;
    }
    lastTap.current = { t: now, zone };
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => {
      lastTap.current = null;
      togglePlay();
    }, 280);
  }, [doSeek, togglePlay, onSurfaceTap]);

  const scrub = useCallback((event: { nativeEvent: { locationX: number } }) => {
    const width = box.current.w;
    const span = player.duration || total || 0;
    if (!width || !span) return;
    const at = Math.max(0, Math.min(1, event.nativeEvent.locationX / width)) * span;
    player.currentTime = at;
    setCurrent(at);
  }, [player, total]);

  const progress = total > 0 ? Math.min(100, (current / total) * 100) : 0;

  return (
    <View
      style={s.wrap}
      onLayout={e => {
        box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
      }}
    >
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel="Reel"
        onPress={onTap}
        onPressIn={() => { held.current = false; }}
        onLongPress={() => {
          if (!onLongPress) return;
          held.current = true;
          onLongPress();
        }}
        delayLongPress={500}
        style={StyleSheet.absoluteFill}
      >
        {warm && !failed && (
          <VideoView
            player={player}
            nativeControls={false}
            contentFit="contain"
            surfaceType="textureView"
            fullscreenOptions={{ enable: false }}
            onFirstFrameRender={() => buffering.current?.(false)}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        )}

        {failed && (
          <View style={s.gone} pointerEvents="none">
            <Text allowFontScaling={false} style={s.goneText}>{t('clipGone')}</Text>
            <Text allowFontScaling={false} style={s.goneHint}>{t('clipRetry')}</Text>
          </View>
        )}

        {flash && (
          <Animated.View
            pointerEvents="none"
            style={[
              s.flash,
              {
                opacity: reveal,
                transform: [{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [1.06, 1] }) }],
              },
            ]}
          >
            <Icon name={flash === 'play' ? 'reelPlay' : 'pause'} size={flash === 'play' ? 28 : 26} color="#FFFFFF" />
          </Animated.View>
        )}

        {badge && (
          <Animated.View
            pointerEvents="none"
            style={[
              badge === 'left' ? s.badgeLeft : s.badgeRight,
              { opacity: badgeRise },
            ]}
          >
            <Icon name={badge === 'left' ? 'seekBack' : 'seekFwd'} size={20} color="#FFFFFF" />
            <Text allowFontScaling={false} style={s.badgeText}>10s</Text>
          </Animated.View>
        )}

        {warm && !playing && !failed && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Play video"
            onPress={() => { onSurfaceTap?.(); togglePlay(); }}
            style={s.play}
          >
            <Icon name="reelPlay" size={28} color="#FFFFFF" />
          </Pressable>
        )}

        <View style={[s.hud, { top: 58 + insets.top }]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? 'Unmute' : 'Mute'}
            onPress={() => { onSurfaceTap?.(); setMuted(m => !m); }}
            hitSlop={6}
            style={s.mute}
          >
            <Icon name={muted ? 'soundOff' : 'sound'} size={16} color="#FFFFFF" />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Seek"
          onPress={e => { onSurfaceTap?.(); scrub(e); }}
          hitSlop={{ top: 14, bottom: 4, left: 0, right: 0 }}
          style={s.progress}
        >
          <View style={[s.fill, { width: `${progress}%` }]} />
        </Pressable>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  // `.auto-video`: the slide's whole box, black behind the bands a clip takes.
  wrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#000000' },

  // `.av-flash`
  flash: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 74,
    height: 74,
    marginLeft: -37,
    marginTop: -37,
    borderRadius: 37,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,12,16,.6)',
  },

  // `.video-play`
  play: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 64,
    height: 64,
    marginLeft: -32,
    marginTop: -32,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,20,25,.72)',
  },

  // `.reel-slide .video-hud`: the row is pushed up under the reel's own header, and
  // the timecode is dropped, so only the sound button is left to place.
  hud: {
    position: 'absolute',
    left: 10,
    right: 10,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  mute: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,.55)',
  },

  // `.av-seek`
  badgeLeft: {
    position: 'absolute',
    top: '50%',
    left: '8%',
    marginTop: -21,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: 'rgba(10,12,16,.66)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.2)',
  },
  badgeRight: {
    position: 'absolute',
    top: '50%',
    right: '8%',
    marginTop: -21,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: 'rgba(10,12,16,.66)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,.2)',
  },
  badgeText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },

  // A clip that will not load keeps the slide's black and says so in the middle of it.
  gone: {
    position: 'absolute',
    left: 28,
    right: 28,
    top: '50%',
    marginTop: -34,
    alignItems: 'center',
    gap: 6,
  },
  goneText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  goneHint: { color: 'rgba(255,255,255,.62)', fontSize: 12.5, textAlign: 'center' },

  // `.video-progress`
  progress: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(255,255,255,.25)',
  },
  fill: { height: 3, backgroundColor: '#FFFFFF' },
});
