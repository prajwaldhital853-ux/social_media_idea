import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, AppState, Dimensions, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useNavigation } from 'expo-router';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { fmtDur } from '../lib/feed';
import { claimVoice, hushExcept, quiet, releaseVoice, speak, stageHeld } from '../lib/mediaVoice';

/**
 * The clip a card plays for itself, ported from components/AutoVideo.tsx at the sizes
 * app/globals.css gives `.auto-video` inside `.media-mosaic.single`: the picture whole
 * with the card's own black standing as the bands, looping, and quiet until the reader
 * asks for sound.
 *
 * Quiet on purpose. A browser refuses an audible clip until it is handed a gesture, so
 * the site's card reaches the reader muted anyway; the phone has no such rule, and a
 * feed that starts shouting at somebody holding it at arm's length is worse than the
 * rule. The same button unmutes it here as there.
 *
 * `active` is the page's answer for the surfaces that know which row is on screen. A
 * card in a feed does not: the feed's list keeps its rows mounted for many screens, so
 * the tile asks the screen itself how much of it is showing, on the slow beat the site's
 * IntersectionObserver would have used.
 */

const SCREEN = Dimensions.get('window').height;
/** The share of the tile that has to be showing for the clip to run: the site's 0.55. */
const IN_VIEW = 0.55;
/**
 * The share that has to be showing for the clip to exist at all. A player is a decoder
 * and a buffer the phone has to hold, and a list keeps its rows mounted for many screens
 * either side of the reader: one player per mounted tile is what takes the app down with
 * the feed open. A tile off the glass holds nothing.
 */
const NEAR = 0.02;
/**
 * How far off the glass a clip starts reading its file.
 *
 * A tile that builds its player only once it is showing pays for the whole first buffer
 * with the reader watching, which is the ring a card's video sits behind for seconds.
 * Building it far ahead costs differently: the decoder spins up and buffers while the
 * reader is still flicking through other cards, which is the scroll stutter the feed
 * complains about. So the distance is the surface's: a page that knows its row (the
 * reel shelf, whose swipe must land running) builds a screen ahead, and a feed card
 * builds half a screen close, where the decoder's work lands on the card it belongs to.
 */
const AHEAD_PAGE = SCREEN * 0.9;
const AHEAD_FEED = SCREEN * 0.4;

type Watch = () => void;

let watches: Watch[] = [];
let beat: ReturnType<typeof setInterval> | null = null;

/**
 * Whether the app itself is in front. A measurement is a trip to the UI thread, and a
 * phone whose tab is in the back has no glass to be measured against.
 */
let inFront = true;
AppState.addEventListener('change', next => { inFront = next === 'active'; });

/**
 * The feed's sound is one choice, not one per card. Turning it on in any clip turns it
 * on for every clip the reader scrolls into, and quieting one quiets the whole shelf,
 * which is what the site's AutoVideo does with the same list of listeners. The reel
 * page keeps its own slider: a reel is watched with sound unless the reader says so.
 */
const soundRoom = new Set<(quiet: boolean) => void>();
let feedQuiet = true;

function setFeedQuiet(next: boolean): void {
  if (feedQuiet === next) return;
  feedQuiet = next;
  for (const fn of soundRoom) fn(next);
}

/**
 * One ticker for every clip on the shelf. A tile that is watching measures itself,
 * and the last one out stops the clock, so an idle feed asks the UI thread nothing.
 */
type Box = React.RefObject<React.ComponentRef<typeof View> | null>;

function follow(box: Box, on: (seen: number, gap: number) => void, awake?: () => boolean): () => void {
  const check: Watch = () => {
    // A full picture is on the glass: nothing behind it needs to know where it is, and the
    // measure is a trip to the UI thread each tile takes twice a second.
    if (stageHeld() || !inFront) return;
    // A screen the stack left mounted measures a box that has not moved, for as long as
    // the reader stays on the page they pushed to.
    if (awake && !awake()) return;
    // The measurement lands on the UI thread after the tile may have gone away, and a
    // throw here is not one tile's problem: it stops the tick for every tile behind it,
    // whose `near` gate then stays open and keeps its decoder. So each watch is answered
    // on its own, and a dead one is dropped rather than left to break the round.
    try {
      box.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        try {
          if (!(h > 0)) return;
          const shown = Math.min(y + h, SCREEN) - Math.max(y, 0);
          // How far the tile is from the glass: below it, or above it on the way back.
          const gap = Math.max(y - SCREEN, -(y + h), 0);
          on(shown / h, gap);
        } catch { /* the tile went away between the ask and the answer */ }
      });
    } catch { /* the node is already off the tree */ }
  };
  watches.push(check);
  if (!beat) beat = setInterval(() => { for (const fn of [...watches]) { try { fn(); } catch { /* one tile's tick is not all of them */ } } }, 600);
  check();
  // The first look can land before the row has a height of its own, so one more goes out
  // as soon as the layout has settled instead of waiting for the beat.
  const soon = setTimeout(check, 60);
  return () => {
    clearTimeout(soon);
    watches = watches.filter(fn => fn !== check);
    if (!watches.length && beat) {
      clearInterval(beat);
      beat = null;
    }
  };
}

interface Props {
  src: string;
  /** The length the upload recorded, so the bar has a span before the clip speaks. */
  duration?: number;
  /** Whether this is the clip the page is showing. Absent means the tile decides. */
  active?: boolean;
  /** A tap that means "open it" rather than "play it", which is what the card does. */
  onOpen?: () => void;
  /** The double tap that walks the clip ten seconds, which the big stage has. */
  seek?: boolean;
  /** The card prints where it is; a poster cell prints only the run time. */
  timecode?: boolean;
  /** The page's own "the tap went somewhere" signal, so an overlay can close with it. */
  onTap?: () => void;
  onBuffering?: (waiting: boolean) => void;
  /**
   * A cover instead of a clip: the tile paints the video's first picture and stops. The
   * profile's reel grid is the site's `<video preload="metadata" muted>`, and a grid where
   * every cell keeps a decoder open on the glass is a grid the phone cannot hold.
   */
  poster?: boolean;
  /** How the picture sits in the tile. A poster cell in a mosaic fills it, as the site's object-fit: cover does. */
  fit?: 'cover' | 'contain';
}

type Zone = 'left' | 'right';

/**
 * The tile's own frame. It watches itself and nothing else: the clip is only built while
 * some of the tile is on the glass, so a list may keep its rows mounted without keeping a
 * decoder alive for each of them.
 */
export default function ClipTile(props: Props) {
  const { active, poster } = props;
  const box = useRef<React.ComponentRef<typeof View> | null>(null);
  const nav = useNavigation();
  // A page that knows its row builds its clip at once. A feed tile waits for its first
  // measurement: a row the list mounts six screens away would otherwise build a decoder
  // and throw it away the frame after.
  const [shown, setShown] = useState(active !== undefined);
  const [near, setNear] = useState(active !== undefined);

  // The page that knows which row is up answers for itself; a card in a feed watches
  // its own box. Both have to agree before the decoder runs.
  const ahead = active !== undefined ? AHEAD_PAGE : AHEAD_FEED;
  useEffect(() => {
    if (active !== undefined && !active) return undefined;
    return follow(box, (ratio, gap) => {
      setShown(ratio >= IN_VIEW);
      // A clip the reader is about to scroll into starts reading its file now. A cover
      // does not: a shelf of them would hold a decoder for every cell on the way.
      setNear(ratio > NEAR || (!poster && gap < ahead));
    }, () => nav.isFocused());
  }, [active, ahead, poster, nav]);

  const on = active === undefined || active;

  return (
    <View ref={box} collapsable={false} style={styles.wrap}>
      {on && near ? <ClipStage {...props} live={on && shown && !poster} /> : null}
    </View>
  );
}

/** The clip itself, built when the tile comes near the glass and dropped when it leaves. */
function ClipStage({
  src, duration, live, onOpen, seek = false, timecode = true, onTap, onBuffering, poster = false, fit = 'contain',
}: Props & { live: boolean }) {
  const { t } = useApp();
  const player = useVideoPlayer(src, p => {
    p.loop = true;
    p.muted = poster ? true : feedQuiet;
    // The reel stage scrubs and prints a running clock, so it wants the fine beat. A
    // feed card's counter counts seconds, and a tick four times a second on every
    // playing clip is a re-render burst the thumb scrolls through.
    p.timeUpdateEventInterval = poster ? 0 : seek ? 0.25 : 1;
    // The reel shelf's own contract: left at their defaults the player holds the clip
    // back until it holds seconds of picture, which is the pause the feed shows before
    // a card's clip starts. Half a second of picture is enough to run.
    p.bufferOptions = {
      preferredForwardBufferDuration: 20,
      minBufferForPlayback: 0.5,
      waitsToMinimizeStalling: false,
    };
  });
  const [playing, setPlaying] = useState(false);
  /**
   * Whether the clip has shown a frame yet. A phone's own recording keeps the index that
   * says where the pictures are at the *end* of the file, so the player reads the whole
   * clip before it can paint the first one, and on a phone network that is a few seconds
   * of the card's black with nothing on it. The ring says the file is coming; the first
   * frame, or a clock that has started, retires it.
   */
  const [framed, setFramed] = useState(false);
  const [muted, setMuted] = useState(poster ? true : feedQuiet);
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(duration || 0);
  const [failed, setFailed] = useState(false);
  // Whether this clip has already been re-opened on its own after an error. One silent
  // second ask, then the card says what it knows.
  const askedAgain = useRef(false);
  const [flash, setFlash] = useState<'play' | 'pause' | null>(null);
  const [badge, setBadge] = useState<Zone | null>(null);
  const frame = useRef({ w: 0 });
  const userPaused = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ t: number; zone: Zone } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const badgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reveal = useRef(new Animated.Value(0)).current;

  /**
   * Whether the tile would be running, read by the screen's own events. A stack leaves
   * the screen it pushed past mounted and the row watcher measures a box that has not
   * moved, so a card the reader walked away from is otherwise still on the air behind
   * the page they landed on.
   */
  const want = useRef(false);
  want.current = live && !failed && !userPaused.current;
  /** Whether the screen holding this tile is the one the reader is on. */
  const onScreen = useRef(true);
  /** Whether the app itself is in front, which is the phone's tab being on screen. */
  const inFront = useRef(true);
  const nav = useNavigation();

  // The clip holds the shelf's voice only while it is mounted, and it loses it, paused,
  // on the way out. One voice is what stops two clips talking over each other. A cover has
  // no voice to hold: it is mute from the first picture to the last.
  useEffect(() => {
    if (poster) return undefined;
    claimVoice(player);
    return () => releaseVoice(player);
  }, [player, poster]);

  useEffect(() => {
    if (poster) return undefined;
    // A tile built while its screen was already behind another never hears the `blur` that
    // would have told it so, because the listeners attach after the event they were waiting
    // for. Ask the screen where the reader is instead of waiting to be told: a clip mounted
    // by a seat change, a re-read or a list that grew while the page was away is otherwise
    // on the air from the second it exists, and it takes the shelf's voice with it.
    onScreen.current = nav.isFocused();
    const away = nav.addListener('blur', () => {
      onScreen.current = false;
      quiet(player);
      // The shelf's sound is a choice made while standing on it. A reader who turned it on,
      // walked to their messages and came back did not ask for it again, so the tile goes
      // quiet on the way out and the flag moves with it for the next clip to mount.
      feedQuiet = true;
      setMuted(true);
    });
    const back = nav.addListener('focus', () => {
      onScreen.current = true;
      if (!want.current || stageHeld()) return;
      hushExcept(player);
      speak(player);
    });
    return () => {
      // The seat can be gone by the time this runs, and a throw in a cleanup is the app
      // closing rather than a page that stopped.
      try {
        away();
        back();
      } catch { /* the navigator is already torn down */ }
    };
  }, [nav, player, poster]);

  /**
   * The phone's own version of a tab sent to the back. Android lets the decoder run on
   * while the app is not in front, so a feed clip keeps speaking from behind whatever the
   * reader opened next and comes back a minute past the frame they left. The clip stops
   * with the app and is asked again at the second it left off; a card the reader stopped
   * themselves stays stopped, because the ask reads the same want the page does.
   *
   * Only the page the reader is standing on is asked again, exactly as in the ticker below.
   * A screen the stack left behind is frozen, not gone: it still hears this event, and every
   * clip on it still wants its voice, so an unguarded ask is the old account — or the account
   * that was just switched out of — starting to speak over the page the reader is on.
   */
  useEffect(() => {
    if (poster) return undefined;
    const sub = AppState.addEventListener('change', next => {
      inFront.current = next === 'active';
      // The phone can take the decoder back while this callback is on its way: the app
      // going away and the tile going away arrive at nearly the same moment, and a throw
      // nobody is standing over at teardown is the screen going blank on the way out.
      if (!inFront.current) {
        quiet(player);
      } else if (want.current && onScreen.current && !stageHeld()) {
        hushExcept(player);
        speak(player);
      }
    });
    return () => sub.remove();
  }, [player, poster]);

  /**
   * A clip the page wants and does not have gets asked again. The first ask can be refused
   * by a decoder that has not finished loading the source, or answered by a hush that landed
   * in between, and nothing else ever asks twice: the card holds its first frame for the
   * rest of the visit, which is what reads as a video that never started. Only the screen
   * the reader is standing on is re-asked; a clip they walked away from stays walked away
   * from, however long the phone is left on the page they landed on. Nor is a clip the app
   * itself stopped above re-asked, which is what keeps a backgrounded feed quiet.
   */
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => {
      if (stageHeld() || !inFront.current || !onScreen.current || !want.current) return;
      // The phone can take the decoder between two beats, and a dead player answers nothing.
      try {
        if (player.playing) return;
      } catch { return; }
      hushExcept(player);
      speak(player);
    }, 1000);
    return () => clearInterval(id);
  }, [live, player]);

  useEffect(() => {
    if (poster) return;
    if (live && !stageHeld() && onScreen.current && !failed && !userPaused.current) {
      hushExcept(player);
      speak(player);
    } else {
      quiet(player);
    }
  }, [live, failed, player, poster]);

  /**
   * A cover is asked for exactly one picture. The player runs so the decoder is forced to
   * hand a frame up — a prepared-but-never-started clip leaves the surface empty on a
   * phone — and it is stopped the moment that frame is rendered, so the grid holds no
   * running clip while the reader scrolls. The tile's own `near` gate is what keeps the
   * count down: a cell off the glass never builds a player at all.
   */
  useEffect(() => {
    if (!poster) return undefined;
    // The way out runs in the same commit that tears the surface down, so the player may
    // already be gone by the time this asks it to stop. `mediaVoice` learned that the
    // hard way: a throw nobody is standing over at unmount time is the app closing.
    speak(player);
    return () => { quiet(player); };
  }, [player, poster]);

  useEffect(() => { player.muted = muted; }, [muted, player]);

  // Every tile on the shelf listens to the one choice the reader made somewhere on it.
  // A cover stays out of that room: it is quiet whatever the feed was asked to be.
  useEffect(() => {
    if (poster) return undefined;
    const follow = (quiet: boolean) => setMuted(quiet);
    soundRoom.add(follow);
    return () => { soundRoom.delete(follow); };
  }, [poster]);

  useEffect(() => {
    const status = player.addListener('statusChange', e => {
      if (e.status === 'error' && !askedAgain.current) {
        // Ask the same address once before the card says the clip is gone. A player that
        // errored holds a source it will not read again, so the clip is opened afresh rather
        // than merely asked to play.
        askedAgain.current = true;
        player.replace(src);
        onBuffering?.(true);
        return;
      }
      setFailed(e.status === 'error');
      onBuffering?.(e.status === 'loading');
    });
    const load = player.addListener('sourceLoad', e => {
      askedAgain.current = false;
      setTotal(e.duration || duration || 0);
      setCurrent(0);
      setFailed(false);
    });
    const playingChange = player.addListener('playingChange', e => {
      setPlaying(e.isPlaying);
      if (e.isPlaying) setFramed(true);
    });
    const time = player.addListener('timeUpdate', e => setCurrent(e.currentTime));
    return () => {
      // These run in the commit that takes the surface down, and a released player has
      // nothing left to unsubscribe.
      try {
        status.remove();
        load.remove();
        playingChange.remove();
        time.remove();
      } catch { /* the player is already back with the phone */ }
    };
  }, [player, duration, onBuffering, src]);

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

  const togglePlay = useCallback(() => {
    if (player.playing) {
      userPaused.current = true;
      player.pause();
      showFlash('pause');
    } else {
      userPaused.current = false;
      if (failed) {
        // A card that gave up on the clip is re-asked, not replayed.
        askedAgain.current = false;
        setFailed(false);
        player.replace(src);
        showFlash('play');
        return;
      }
      setFailed(false);
      hushExcept(player);
      player.play();
      showFlash('play');
    }
  }, [failed, player, showFlash, src]);

  const doSeek = useCallback((zone: Zone) => {
    const span = player.duration || total || 0;
    const at = Math.max(0, Math.min(span, player.currentTime + (zone === 'left' ? -10 : 10)));
    player.currentTime = at;
    setCurrent(at);
    setBadge(zone);
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
    badgeTimer.current = setTimeout(() => setBadge(null), 760);
  }, [player, total]);

  /**
   * A tap that goes somewhere wins. Otherwise the second tap in the same half of a
   * seekable clip jumps ten seconds and a lone tap is the pause.
   */
  const onTapPress = useCallback((event: { nativeEvent: { locationX: number } }) => {
    onTap?.();
    if (onOpen) { onOpen(); return; }
    if (!seek) { togglePlay(); return; }
    const width = frame.current.w;
    if (!width) return;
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
  }, [doSeek, onOpen, onTap, seek, togglePlay]);

  const scrub = useCallback((event: { nativeEvent: { locationX: number } }) => {
    const width = frame.current.w;
    const span = player.duration || total || 0;
    if (!width || !span) return;
    const at = Math.max(0, Math.min(1, event.nativeEvent.locationX / width)) * span;
    player.currentTime = at;
    setCurrent(at);
  }, [player, total]);

  const progress = total > 0 ? Math.min(100, (current / total) * 100) : 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={onOpen ? 'Open video' : 'Play video'}
      onPress={onTapPress}
      onLayout={e => { frame.current = { w: e.nativeEvent.layout.width }; }}
      style={StyleSheet.absoluteFill}
    >
      {!failed && (
        <VideoView
          player={player}
          nativeControls={false}
          contentFit={fit}
          surfaceType="textureView"
          fullscreenOptions={{ enable: false }}
          onFirstFrameRender={() => {
            setFramed(true);
            onBuffering?.(false);
            if (poster) player.pause();
          }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}

      {failed && (
        <View style={styles.unavailable}>
          <Text allowFontScaling={false} style={styles.unavailableText}>
            {t('clipGone')}
          </Text>
        </View>
      )}

      {!poster && flash && !failed && (
        <Animated.View
          pointerEvents="none"
          style={[styles.flash, { opacity: reveal }]}
        >
          <Icon name={flash === 'play' ? 'reelPlay' : 'pause'} size={flash === 'play' ? 28 : 26} color="#FFFFFF" />
        </Animated.View>
      )}

      {!poster && badge && !failed && (
        <View pointerEvents="none" style={[styles.badge, badge === 'left' ? styles.badgeLeft : styles.badgeRight]}>
          <Icon name={badge === 'left' ? 'seekBack' : 'seekFwd'} size={20} color="#FFFFFF" />
          <Text allowFontScaling={false} style={styles.badgeText}>10s</Text>
        </View>
      )}

      {!failed && !framed && (
        <View pointerEvents="none" style={styles.wait}>
          <ActivityIndicator size="small" color="rgba(255,255,255,.82)" />
        </View>
      )}

      {poster || playing || failed || !framed ? null : (
        <View pointerEvents="none" style={styles.play}>
          <Icon name="reelPlay" size={28} color="#FFFFFF" />
        </View>
      )}

      {!poster && !failed && (
        <View style={styles.hud} pointerEvents="box-none">
          <View style={styles.duration}>
            <Text allowFontScaling={false} style={styles.durationText}>
              {timecode ? `${fmtDur(current)} / ${fmtDur(total || duration || 0)}` : fmtDur(duration || total)}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? 'Unmute' : 'Mute'}
            onPress={() => { onTap?.(); setFeedQuiet(!muted); }}
            hitSlop={6}
            style={styles.mute}
          >
            <Icon name={muted ? 'soundOff' : 'sound'} size={15} color="#FFFFFF" />
          </Pressable>
        </View>
      )}

      {!failed && seek && (
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Seek"
          onPress={e => { onTap?.(); scrub(e); }}
          hitSlop={{ top: 14, bottom: 4, left: 0, right: 0 }}
          style={styles.progress}
        >
          <View style={[styles.fill, { width: `${progress}%` }]} />
        </Pressable>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // `.auto-video`: black behind the bands a clip takes.
  wrap: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#000000', overflow: 'hidden' },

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

  // The clip is still reading its own file: the same black, with a ring that says so.
  wait: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },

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

  // `.auto-video .video-hud`: the timecode at one foot, the sound button at the other.
  hud: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  duration: {
    backgroundColor: 'rgba(0,0,0,.75)',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  durationText: { color: '#FFFFFF', fontSize: 12, fontWeight: '500', fontVariant: ['tabular-nums'] },
  mute: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,.75)',
  },

  // `.av-seek`
  badge: {
    position: 'absolute',
    top: '50%',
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
  badgeLeft: { left: '8%' },
  badgeRight: { right: '8%' },
  badgeText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },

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

  // A clip the shelf no longer has: the site leaves the frame black, and this names it.
  unavailable: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  unavailableText: { color: 'rgba(255,255,255,.72)', fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
