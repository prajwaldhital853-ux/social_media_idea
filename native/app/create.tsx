import React, { useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Easing, Image, Modal, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Circle, Svg } from 'react-native-svg';
import Avatar from '../components/Avatar';
import Bubble from '../components/Bubble';
import ChatEmojiTray from '../components/chat/EmojiSheet';
import { Toast } from '../components/Chrome';
import Icon from '../components/Icon';
import Popover, { type Anchor } from '../components/Popover';
import ScheduleSteps from '../components/ScheduleSteps';
import { useApp } from '../lib/AppContext';
import { ApiError, api, mediaUrl } from '../lib/api';
import { fmtDur, mapPost, type MediaCell } from '../lib/feed';
import { SHIPPED, fetchLimits, type Limits } from '../lib/limits';
import { setPostDraft, takeCreateDraft } from '../lib/draftMedia';
import { openPromo } from '../lib/promos';
import { farthestMs, fetchQueue, schedulePost, soonestMs, whenLabel } from '../lib/schedule';
import { pickAttachments, type Attachment } from '../lib/pickMedia';
import useKeyboardBand from '../lib/useKeyboardBand';

/**
 * The composer, lifted from `app/create/page.tsx` row for row: the same author card,
 * the same two audiences, the same place list and feeling grid, the same caps read at
 * the same door, the same ring that only ever reports a stage the app is really in,
 * and the same sentence when the server says no.
 */

const PLACES = ['Kathmandu', 'Pokhara', 'Lalitpur', 'Bhaktapur', 'Chitwan', 'Butwal', 'Dharan', 'Nepalgunj'];
const MOODS = [
  { emoji: '😊', label: 'happy' },
  { emoji: '🥰', label: 'loved' },
  { emoji: '😇', label: 'blessed' },
  { emoji: '🤩', label: 'excited' },
  { emoji: '🙏', label: 'grateful' },
  { emoji: '😌', label: 'calm' },
  { emoji: '🎉', label: 'festive' },
  { emoji: '😴', label: 'tired' },
];
/** The ring only ever reports a stage the app is really in: sent, or confirmed. */
const PUBLISHING = 12;
const PUBLISHED = 100;
const PAD = 16;
const GAP = 8;
/** The shell a clip is shown in, since a phone cannot preview a video frame. */
const SHELL = '#0B0F14';

/** The first hashtag becomes the interest category, exactly as on the site. */
const hashtagOf = (text: string): string => {
  const hit = /#([^\s,.!?;:"'()[\]#]+)/.exec(text || '');
  return hit ? hit[1] : '';
};

/** A panel appears rather than snapping open, the way the site's grid-rows slide runs. */
function Reveal({ children }: { children: React.ReactNode }) {
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, {
      toValue: 1,
      duration: 240,
      easing: Easing.bezier(0.2, 0.9, 0.3, 1),
      useNativeDriver: true,
    }).start();
  }, [fade]);
  return (
    <Animated.View style={{ opacity: fade, transform: [{ translateY: fade.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }}>
      {children}
    </Animated.View>
  );
}

/**
 * The row's own pictures, carried back into the composer's shelf. Their `src` is the
 * absolute address the site sends on a PATCH, and the server reads it as the same url it
 * stored, so an edit that leaves a photo alone does not re-upload it.
 */
const carried = (cells: MediaCell[]): Attachment[] =>
  cells
    .filter(m => m.src && /^https?:/i.test(m.src))
    .map(m => ({
      uri: m.src,
      url: m.src,
      kind: m.kind,
      width: m.width || 0,
      height: m.height || 0,
      duration: m.duration || 0,
    }));

export default function CreatePost() {
  const { me, booted, mode, theme, t } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ post?: string | string[] }>();
  // `openComposer(post.id)` on the site hands the same form the row being edited. Here the
  // card pushes this page with the id, and the form writes a PATCH instead of a POST.
  const editing = Number(Array.isArray(params.post) ? params.post[0] : params.post) || 0;
  const insets = useSafeAreaInsets();
  const band = useKeyboardBand();
  const screen = Dimensions.get('window');
  const inner = Math.min(screen.width, 680) - PAD * 2;
  const cell = (inner - GAP * 2) / 3;
  /** The grid is four across inside a card that carries its own 14px of air. */
  const moodW = (Math.min(screen.width, 680) - PAD * 2 - 28 - 24) / 4;
  /** Seven days wide, inside a box that carries its own 12px of air and six 6px gaps. */
  const schedCell = Math.min(48, Math.floor((Math.min(screen.width, 680) - PAD * 2 - 24 - 36) / 7));

  const [limits, setLimits] = useState<Limits>(SHIPPED);
  const [text, setText] = useState('');
  const [media, setMedia] = useState<Attachment[]>([]);
  const [mood, setMood] = useState('');
  const [place, setPlace] = useState('');
  const [placeDraft, setPlaceDraft] = useState('');
  const [panel, setPanel] = useState<'location' | 'feeling' | null>(null);
  const [audience, setAudience] = useState<'public' | 'followers'>('public');
  const [audienceAt, setAudienceAt] = useState<Anchor | null>(null);
  const [kind, setKind] = useState<'post' | 'reel'>('post');
  const [publishKind, setPublishKind] = useState<'post' | 'reel'>('post');
  const [progress, setProgress] = useState<number | null>(null);
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [escapable, setEscapable] = useState(false);
  const [toast, setToast] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  // The composer publishes now unless the reader asks it to wait, so `sched` is the door
  // and `plan` is only ever the minute the three steps actually confirmed.
  const [sched, setSched] = useState(false);
  const [plan, setPlan] = useState(0);
  const [placing, setPlacing] = useState(false);
  const [range, setRange] = useState({ first: soonestMs(15), last: farthestMs(90) });
  const [queue, setQueue] = useState({ open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90 });
  const field = useRef<React.ComponentRef<typeof TextInput>>(null);

  const dismissed = useRef(false);
  const escapeAt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastAt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chip = useRef<React.ComponentRef<typeof Pressable>>(null);

  useEffect(() => () => {
    if (escapeAt.current) clearTimeout(escapeAt.current);
    if (leave.current) clearTimeout(leave.current);
    if (toastAt.current) clearTimeout(toastAt.current);
  }, []);

  const showToast = (message: string) => {
    if (toastAt.current) clearTimeout(toastAt.current);
    setToast(message);
    toastAt.current = setTimeout(() => setToast(''), 2600);
  };

  // Only once the session is known: a cold open of this route restores the sign-in a
  // beat later, and turning around before that throws away a draft the reader brought.
  useEffect(() => {
    if (booted && !me) router.replace('/');
  }, [booted, me, router]);

  useEffect(() => {
    const draft = takeCreateDraft();
    if (draft) {
      setMedia(draft.media);
      setKind(draft.kind);
    }
  }, []);

  // The row being edited, read at the door the post page reads it. Whatever the reader
  // last typed is thrown away on purpose: an edit opens with what the server has.
  useEffect(() => {
    if (!editing) return undefined;
    let alive = true;
    setBusy(true);
    api.get<Record<string, unknown>>(`/api/posts/${editing}/`)
      .then((row) => {
        if (!alive) return;
        const fresh = mapPost(row);
        const cells = carried(fresh.media);
        setText(fresh.text);
        setMedia(cells);
        setKind(cells.some(m => m.kind === 'video') ? 'reel' : 'post');
      })
      .catch((err) => {
        if (!alive) return;
        showToast(err instanceof ApiError && err.detail ? err.detail : 'This post could not be opened.');
      })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  useEffect(() => {
    let alive = true;
    void fetchLimits().then((row) => { if (alive) setLimits(row); });
    return () => { alive = false; };
  }, []);

  // The queue is read the moment a composer opens, so a person finds out there is no slot
  // left while they are still writing, not after the caption is finished.
  useEffect(() => {
    if (editing) return undefined;
    let alive = true;
    void fetchQueue().then((answer) => {
      if (!alive) return;
      setQueue({
        open: answer.open, ceiling: answer.ceiling,
        minLeadMinutes: answer.minLeadMinutes, maxDays: answer.maxDays,
      });
      setRange({ first: soonestMs(answer.minLeadMinutes), last: farthestMs(answer.maxDays) });
    });
    return () => { alive = false; };
  }, [editing]);

  // The window is re-measured the moment the reader asks to wait: a composer left on screen
  // for an hour has moved its own earliest minute along with it. Nothing here picks a minute
  // for them. The three steps do that, and only after they are walked.
  const slotsLeft = Math.max(0, queue.ceiling - queue.open);
  const chooseMode = (next: boolean) => {
    if (!next) {
      setSched(false);
      setPlan(0);
      return;
    }
    if (!slotsLeft) {
      showToast(`You already have ${queue.open} posts waiting. The ceiling is ${queue.ceiling}.`);
      return;
    }
    setRange({ first: soonestMs(queue.minLeadMinutes), last: farthestMs(queue.maxDays) });
    setSched(true);
  };
  const floor = Math.max(range.first, Date.now() + 60000);

  const photos = media.filter((m) => m.kind === 'image').length;
  const clips = media.filter((m) => m.kind === 'video').length;
  const atCap = photos >= limits.photoCount && clips >= limits.videoCount;
  const single = media.length === 1;
  const moodMeta = MOODS.find((m) => m.label === mood);

  const attach = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const chosen = await pickAttachments(
        {
          allow: photos >= limits.photoCount ? 'videos' : clips >= limits.videoCount ? 'images' : 'both',
          photoCount: limits.photoCount,
          videoCount: limits.videoCount,
          photoMb: limits.photoMb,
          videoMb: limits.videoMb,
          videoSeconds: limits.videoSeconds,
          heldImages: photos,
          heldVideos: clips,
        },
        (name, pct) => setUpload({ name, pct }),
      );
      if (chosen.length) setMedia((prev) => [...prev, ...chosen]);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'This file could not be opened. Try another one.');
    } finally {
      setBusy(false);
      setUpload(null);
    }
  };

  const canPost = !busy && !placing && progress === null
    && (text.trim().length > 0 || media.length > 0)
    && (!sched || (plan >= floor && plan >= range.first));

  const insertEmoji = (em: string) => {
    setText(prev => prev + em);
    field.current?.focus();
  };

  const publish = async (which: 'post' | 'reel') => {
    if (!me || !canPost) return;
    // The same wall the site puts up before it rewrites the row: a campaign is still
    // buying reach for what the desk approved, and an edit would change what people are
    // being shown without a fresh review. The draft stays on the screen either way.
    if (editing && openPromo(editing)) {
      showToast(t('promoEditHold', { what: t('dpost') }));
      return;
    }
    if (which === 'reel' && clips === 0) {
      setError('Attach a video first to publish a reel.');
      return;
    }
    const cells = media
      .filter((m) => /^https?:/i.test(m.url))
      .map((m) => ({
        kind: m.kind,
        url: m.url,
        duration: m.duration,
        ...(m.width && m.height ? { width: m.width, height: m.height } : {}),
      }));
    // A scheduled post is handed to the server with its minute attached. The site's own
    // clock puts it on the feed, so the app is allowed to close the moment it is accepted.
    if (plan) {
      if (plan < floor) {
        setError('That minute has already gone by. Pick a later time.');
        return;
      }
      setPlacing(true);
      const when = whenLabel(plan);
      try {
        await schedulePost({
          text: text.trim(),
          audience,
          mood: mood || '',
          place: place || '',
          category: hashtagOf(text),
          media: cells,
          publishAt: plan,
        });
        setText('');
        setMedia([]);
        setMood('');
        setPlace('');
        setPanel(null);
        setPlan(0);
        setSched(false);
        setQueue((prev) => ({ ...prev, open: prev.open + 1 }));
        showToast(`Scheduled for ${when}, Nepal time.`);
        leave.current = setTimeout(() => {
          router.push('/scheduled');
        }, 600);
      } catch (err) {
        setError(err instanceof ApiError && err.detail
          ? err.detail
          : (err instanceof Error && err.message ? err.message : 'Your post could not be scheduled.'));
      } finally {
        setPlacing(false);
      }
      return;
    }
    setPublishKind(which);
    setError('');
    dismissed.current = false;
    setEscapable(false);
    setProgress(PUBLISHING);
    escapeAt.current = setTimeout(() => setEscapable(true), 5000);
    const line = editing ? 'Post updated.' : which === 'reel' ? 'Reel published.' : 'Post published.';
    try {
      if (editing) {
        // The words and the pictures, and nothing else. The site's composer sends these
        // two on an edit and leaves the audience, the feeling, the place and the hashtag
        // the first publish chose alone, and the server leaves whatever it is not told.
        const row = await api.patch<Record<string, unknown>>(`/api/posts/${editing}/`, {
          text: text.trim(),
          media: cells,
        });
        setPostDraft({ row: mapPost(row), line });
      } else {
        await api.post('/api/posts/', {
          text: text.trim(),
          audience,
          mood: mood || '',
          place: place || '',
          category: hashtagOf(text),
          media: cells,
        });
      }
      if (escapeAt.current) clearTimeout(escapeAt.current);
      if (dismissed.current) {
        setProgress(null);
        showToast(line);
        return;
      }
      setProgress(PUBLISHED);
      // The site hands the reader home with the toast still standing. The app's bar
      // belongs to the page it was raised on, so the words ride along with them.
      leave.current = setTimeout(() => {
        // An edit goes back to the card it came from, which takes the saved row out of
        // the draft and paints itself with it.
        if (editing) {
          if (router.canGoBack()) router.back();
          else router.replace('/feed');
          return;
        }
        router.replace({ pathname: '/feed', params: { flashed: line } });
      }, 700);
    } catch (err) {
      // A post the server refused keeps its text and attachments on the screen.
      if (escapeAt.current) clearTimeout(escapeAt.current);
      setProgress(null);
      showToast(err instanceof ApiError && err.detail
        ? err.detail
        : (err instanceof Error && err.message ? err.message : 'Your post could not be published.'));
    }
  };

  if (!me) {
    return (
      <View style={[st.screen, { backgroundColor: theme.paper }]}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      </View>
    );
  }

  return (
    <View style={[st.screen, { paddingBottom: band.pad }]} onLayout={band.onLayout}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <View style={st.screen}>
        <View style={[st.header, { paddingTop: 10 + insets.top, borderBottomColor: theme.line, backgroundColor: theme.paper }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/feed'))}
            style={st.back}
            hitSlop={8}
          >
            <Icon name="back" size={22} color={theme.ink} />
          </Pressable>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.title, { color: theme.ink }]}>
            {editing ? t('editPost') : kind === 'reel' ? 'Create reel' : 'Create post'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Scheduled posts"
            onPress={() => router.push('/scheduled')}
            style={({ pressed }) => [st.queued, {
              borderColor: theme.line,
              backgroundColor: pressed ? theme.tint : theme.paper,
            }]}
            hitSlop={6}
          >
            <Icon name="calendar" size={17} color={theme.ink} />
            {queue.open > 0 && (
              <Text allowFontScaling={false} style={[st.queuedN, {
                backgroundColor: theme.brand, color: theme.onBrand,
              }]}
              >
                {queue.open > 9 ? '9+' : queue.open}
              </Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editing ? t('save') : sched ? 'Schedule' : 'Post'}
            disabled={!canPost}
            onPress={() => { void publish(kind); }}
            style={({ pressed }) => [st.send, {
              backgroundColor: theme.brand,
              opacity: canPost ? (pressed ? 0.86 : 1) : 0.45,
              shadowColor: theme.brandRing,
            }]}
          >
            <Text allowFontScaling={false} style={[st.sendText, { color: theme.onBrand }]}>
              {editing ? t('save') : sched ? 'Schedule' : 'Post'}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[st.body, { paddingBottom: 24 }]}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode="interactive"
        >
          {!editing && (
            <View style={st.modeWrap}>
              <View style={[st.modeSeg, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: !sched }}
                  onPress={() => chooseMode(false)}
                  style={({ pressed }) => [st.modeOpt, {
                    backgroundColor: sched ? 'transparent' : theme.brand,
                    opacity: pressed && !sched ? 0.86 : 1,
                  }]}
                >
                  <Text allowFontScaling={false} style={[st.modeText, { color: sched ? theme.muted : theme.onBrand }]}>Post now</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: sched }}
                  onPress={() => chooseMode(true)}
                  style={({ pressed }) => [st.modeOpt, {
                    backgroundColor: sched ? theme.brand : 'transparent',
                    opacity: pressed && sched ? 0.86 : 1,
                  }]}
                >
                  <Text allowFontScaling={false} style={[st.modeText, { color: sched ? theme.onBrand : theme.muted }]}>Schedule for later</Text>
                </Pressable>
              </View>
              {sched ? (
                <Reveal>
                  <ScheduleSteps
                    value={plan}
                    min={floor}
                    max={range.last}
                    onChange={setPlan}
                    onConfirm={() => { void publish(kind); }}
                    onCancel={() => chooseMode(false)}
                    busy={busy || placing}
                    cell={schedCell}
                  />
                </Reveal>
              ) : (
                <Text allowFontScaling={false} style={[st.modeNote, { color: theme.muted }]}>
                  {`Goes out as soon as you tap Post · ${slotsLeft} of ${queue.ceiling} waiting slots free`}
                </Text>
              )}
            </View>
          )}

          <View style={st.author}>
            <Avatar
              person={{ username: String(me.username || ''), name: me.name, avatar: me.avatar as string | undefined }}
              size={44}
            />
            <View style={st.authorCopy}>
              <Text allowFontScaling={false} numberOfLines={1} style={[st.authorName, { color: theme.ink }]}>{me.name}</Text>
              {/* An edit rewrites the words and the pictures, which is all the site's
                  composer lets it rewrite. The audience a post went out to stays put. */}
              {!editing && (
                <Pressable
                  ref={chip}
                  accessibilityRole="button"
                  accessibilityLabel="Audience"
                  onPress={() => {
                    if (audienceAt) { setAudienceAt(null); return; }
                    chip.current?.measureInWindow((x, y, w, h) => setAudienceAt({ x, y, w, h }));
                  }}
                  style={[st.audience, { borderColor: theme.line, backgroundColor: theme.surface }]}
                >
                  <Icon name={audience === 'public' ? 'globe' : 'users'} size={12} color={theme.muted} />
                  <Text allowFontScaling={false} style={[st.audienceText, { color: theme.muted }]}>
                    {audience === 'public' ? 'Public' : 'Followers'}
                  </Text>
                  <View style={st.audienceChev}>
                    <Icon name="chev" size={11} color={theme.muted} />
                  </View>
                </Pressable>
              )}
            </View>
          </View>

          <TextInput
            ref={field}
            value={text}
            onChangeText={setText}
            multiline
            maxLength={limits.textChars}
            placeholder={`What's on your mind, ${String(me.name || '').split(' ')[0]}?`}
            placeholderTextColor={theme.muted}
            accessibilityLabel="Post caption"
            autoCorrect
            spellCheck={false}
            style={[st.text, { color: theme.ink }]}
          />

          <View style={st.emojiBar}>
            {/* The same forty faces the comment box and the thread hand out. The tray
                hangs over the caption, not over the keypad, and nothing here takes the
                seat away from the field: a phone keeps its keyboard up through a pick. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('emojiPicker')}
              onPress={() => { setEmojiOpen(v => !v); field.current?.focus(); }}
              style={({ pressed }) => [
                st.emojiBtn,
                { borderColor: theme.line, backgroundColor: emojiOpen ? theme.brandTint : 'transparent' },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Icon name="smile" size={19} color={emojiOpen ? theme.brand : theme.muted} />
            </Pressable>
            {emojiOpen && <ChatEmojiTray onPick={insertEmoji} />}
          </View>

          {!editing && (!!mood || !!place) && (
            <View style={st.chips}>
              {!!mood && (
                <View style={[st.chip, { backgroundColor: theme.brandTint, borderColor: theme.brandRing }]}>
                  <Text allowFontScaling={false} style={[st.chipText, { color: theme.ink }]}>{`${moodMeta?.emoji || '🙂'}  feeling ${mood}`}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Remove feeling" onPress={() => setMood('')} hitSlop={6} style={st.chipX}>
                    <Icon name="x" size={11} color={theme.muted} />
                  </Pressable>
                </View>
              )}
              {!!place && (
                <View style={[st.chip, st.chipPlace, { backgroundColor: theme.tint, borderColor: theme.line }]}>
                  <Icon name="pin" size={13} color={theme.ink} />
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.chipText, { color: theme.ink }]}>{place}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Remove location" onPress={() => setPlace('')} hitSlop={6} style={st.chipX}>
                    <Icon name="x" size={11} color={theme.muted} />
                  </Pressable>
                </View>
              )}
            </View>
          )}

          <View style={st.media}>
            {media.map((item, i) => {
              // The cell is measured in points and its picture is given the same box,
              // the way the feed's mosaic and the crop sheet size theirs: a shelf that
              // leans on aspectRatio and an inset-only image paints a frame and no file.
              const box = single
                ? { width: inner, height: Math.round(inner * 10 / 16) }
                : { width: cell, height: cell };
              // The site's own order, `item.src || item.gen`: the address the upload
              // answered with, and the file still on the phone when there is no address.
              const shot = mediaUrl(item.url) || item.uri;
              return (
              <View
                key={`${item.kind}-${item.url}-${i}`}
                style={[
                  st.cellBox,
                  box,
                  { borderColor: theme.line, backgroundColor: theme.surface },
                ]}
              >
                {item.kind === 'video' ? (
                  <View style={[StyleSheet.absoluteFill, st.clip]}>
                    <Icon name="play" size={26} color="#FFFFFF" />
                  </View>
                ) : (
                  shot && (
                    <Image
                      source={{ uri: shot }}
                      accessibilityLabel={`Attachment ${i + 1}`}
                      style={box}
                      resizeMode="cover"
                      resizeMethod="resize"
                    />
                  )
                )}
                {item.kind === 'video' && (
                  <View style={st.dur}>
                    <Icon name="video" size={13} color="#FFFFFF" />
                    <Text allowFontScaling={false} style={st.durText}>{fmtDur(item.duration)}</Text>
                  </View>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove attachment ${i + 1}`}
                  onPress={() => setMedia((prev) => prev.filter((_, n) => n !== i))}
                  style={st.remove}
                >
                  <Icon name="x" size={13} color="#FFFFFF" />
                </Pressable>
              </View>
              );
            })}
            {!atCap && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add a photo or video"
                disabled={busy}
                onPress={() => { void attach(); }}
                style={({ pressed }) => [
                  st.add,
                  single ? st.addWide : { width: cell, aspectRatio: 1 },
                  {
                    borderColor: theme.line,
                    backgroundColor: pressed ? theme.brandTint : theme.surface,
                    opacity: busy ? 0.5 : 1,
                  },
                ]}
              >
                <View style={[st.addDot, { backgroundColor: theme.tint }]}>
                  <Icon name="plus" size={17} color={theme.brand} />
                </View>
                <Text allowFontScaling={false} style={[st.addText, { color: theme.muted }]}>Photo/video</Text>
              </Pressable>
            )}
            {!!upload && (
              <View style={[st.upload, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.uploadName, { color: theme.muted }]}>{upload.name}</Text>
                <View style={[st.track, { backgroundColor: theme.tint }]}>
                  <View style={[st.trackFill, { width: `${upload.pct}%`, backgroundColor: theme.brand }]} />
                </View>
                <Text allowFontScaling={false} style={[st.uploadPct, { color: theme.ink }]}>{upload.pct}%</Text>
              </View>
            )}
          </View>

          <View style={[st.addons, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text allowFontScaling={false} style={[st.addonsTitle, { color: theme.muted }]}>Add to your post</Text>

            {!atCap && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => { void attach(); }}
                style={({ pressed }) => [st.addonRow, pressed ? { backgroundColor: theme.tint } : null, busy ? st.dim : null]}
              >
                <Bubble size={38} radius={19} id="addon-photo" from="#34c77b" to="#1d9e5f">
                  <Icon name="photo" size={20} color="#FFFFFF" />
                </Bubble>
                <View style={st.addonCopy}>
                  <Text allowFontScaling={false} style={[st.addonTitle, { color: theme.ink }]}>Photos/videos</Text>
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.addonSub, { color: theme.muted }]}>
                    {media.length
                      ? `${photos}/${limits.photoCount} photos · ${clips}/${limits.videoCount} videos`
                      : `Up to ${limits.photoCount} photos + ${limits.videoCount} videos`}
                  </Text>
                </View>
                <View style={[st.addonGo, { backgroundColor: theme.tint }]}>
                  <Icon name="plus" size={15} color={theme.brand} />
                </View>
              </Pressable>
            )}

            {!editing && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Location"
                onPress={() => { setPanel((p) => (p === 'location' ? null : 'location')); setPlaceDraft(place); }}
                style={({ pressed }) => [st.addonRow, (panel === 'location' || pressed) ? { backgroundColor: theme.tint } : null]}
              >
                <Bubble size={38} radius={19} id="addon-place" from="#ff6b5e" to="#e02d3c">
                  <Icon name="pin" size={20} color="#FFFFFF" />
                </Bubble>
                <View style={st.addonCopy}>
                  <Text allowFontScaling={false} style={[st.addonTitle, { color: theme.ink }]}>Location</Text>
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.addonSub, { color: theme.muted }]}>{place || 'Tag a place'}</Text>
                </View>
                <View style={[st.chevWrap, { transform: [{ rotate: panel === 'location' ? '90deg' : '-90deg' }] }]}>
                  <Icon name="chev" size={16} color={panel === 'location' ? theme.brand : theme.muted} />
                </View>
              </Pressable>
            )}
            {panel === 'location' && (
              <Reveal>
                <View style={st.placeForm}>
                  <TextInput
                    value={placeDraft}
                    onChangeText={setPlaceDraft}
                    maxLength={60}
                    placeholder="Search or type a place…"
                    placeholderTextColor={theme.muted}
                    accessibilityLabel="Location"
                    autoCorrect={false}
                    spellCheck={false}
                    returnKeyType="done"
                    onSubmitEditing={() => {
                      const next = placeDraft.trim();
                      if (next) { setPlace(next); setPanel(null); }
                    }}
                    style={[st.placeInput, { borderColor: theme.line, backgroundColor: theme.paper, color: theme.ink }]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={!placeDraft.trim()}
                    onPress={() => {
                      const next = placeDraft.trim();
                      if (!next) return;
                      setPlace(next);
                      setPanel(null);
                    }}
                    style={({ pressed }) => [st.placeSave, {
                      backgroundColor: theme.brand,
                      opacity: placeDraft.trim() ? (pressed ? 0.86 : 1) : 0.45,
                    }]}
                  >
                    <Text allowFontScaling={false} style={[st.placeSaveText, { color: theme.onBrand }]}>Save</Text>
                  </Pressable>
                </View>
                <View style={st.places}>
                  {PLACES.filter((p) => !placeDraft || p.toLowerCase().includes(placeDraft.toLowerCase())).map((p) => {
                    const on = place === p;
                    return (
                      <Pressable
                        key={p}
                        accessibilityRole="button"
                        onPress={() => { setPlace(p); setPanel(null); }}
                        style={[st.placeChip, {
                          borderColor: on ? theme.brand : theme.line,
                          backgroundColor: on ? theme.brand : theme.paper,
                        }]}
                      >
                        <Text allowFontScaling={false} style={[st.placeChipText, { color: on ? theme.onBrand : theme.ink }]}>{p}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </Reveal>
            )}

            {!editing && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Feeling/activity"
                onPress={() => setPanel((p) => (p === 'feeling' ? null : 'feeling'))}
                style={({ pressed }) => [st.addonRow, (panel === 'feeling' || pressed) ? { backgroundColor: theme.tint } : null]}
              >
                <Bubble size={38} radius={19} id="addon-mood" from="#ffc24d" to="#f59e0b">
                  <Icon name="smile" size={20} color="#FFFFFF" />
                </Bubble>
                <View style={st.addonCopy}>
                  <Text allowFontScaling={false} style={[st.addonTitle, { color: theme.ink }]}>Feeling/activity</Text>
                  <Text allowFontScaling={false} numberOfLines={1} style={[st.addonSub, { color: theme.muted }]}>
                    {mood ? `${moodMeta?.emoji || '🙂'} feeling ${mood}` : 'How are you feeling?'}
                  </Text>
                </View>
                <View style={[st.chevWrap, { transform: [{ rotate: panel === 'feeling' ? '90deg' : '-90deg' }] }]}>
                  <Icon name="chev" size={16} color={panel === 'feeling' ? theme.brand : theme.muted} />
                </View>
              </Pressable>
            )}
            {panel === 'feeling' && (
              <Reveal>
                <View style={st.moods}>
                  {MOODS.map((m) => {
                    const on = mood === m.label;
                    return (
                      <Pressable
                        key={m.label}
                        accessibilityRole="button"
                        onPress={() => { setMood(m.label); setPanel(null); }}
                        style={[st.mood, {
                          width: moodW,
                          borderColor: on ? theme.amber : theme.line,
                          backgroundColor: on ? 'rgba(253,160,65,0.16)' : theme.paper,
                        }]}
                      >
                        <Text allowFontScaling={false} style={st.moodEmoji}>{m.emoji}</Text>
                        <Text allowFontScaling={false} style={[st.moodLabel, { color: on ? theme.ink : theme.muted }]}>{m.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </Reveal>
            )}
          </View>

          {busy && !upload && (
            <Text allowFontScaling={false} style={[st.feedback, { backgroundColor: theme.tint, color: theme.muted }]}>Preparing your attachment…</Text>
          )}
          {!!error && (
            <Text allowFontScaling={false} style={[st.feedback, { backgroundColor: theme.brandTint, color: theme.brand, borderColor: theme.brandRing }]}>{error}</Text>
          )}
        </ScrollView>

        <View style={[st.footer, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: 10 + band.foot }]}>
          <Text
            allowFontScaling={false}
            style={[st.count, { color: text.length > limits.textChars - 100 ? theme.brand : theme.muted }, text.length > limits.textChars - 100 ? st.countWarn : null]}
          >
            {text.length}/{limits.textChars}
          </Text>
        </View>

        {!!audienceAt && (
          <Popover
            anchor={audienceAt}
            width={230}
            align="left"
            placement="below"
            gap={6}
            screen={{ width: screen.width, height: screen.height }}
            onClose={() => setAudienceAt(null)}
          >
            <View style={[st.menu, { backgroundColor: theme.paper, borderColor: theme.line }]}>
              {(['public', 'followers'] as const).map((option) => {
                const on = audience === option;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="menuitem"
                    onPress={() => { setAudience(option); setAudienceAt(null); }}
                    style={({ pressed }) => [st.menuRow, (on || pressed) ? { backgroundColor: on ? theme.brandTint : theme.surface } : null]}
                  >
                    <Icon name={option === 'public' ? 'globe' : 'users'} size={18} color={theme.brand} />
                    <View style={st.menuCopy}>
                      <Text allowFontScaling={false} style={[st.menuTitle, { color: theme.ink }]}>{option === 'public' ? 'Public' : 'Followers'}</Text>
                      <Text allowFontScaling={false} style={[st.menuSub, { color: theme.muted }]}>
                        {option === 'public' ? 'Anyone on Exposing' : 'Only people who follow you'}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </Popover>
        )}

        {progress !== null && (
          <Modal visible transparent animationType="none" onRequestClose={() => {
            if (escapable && progress < PUBLISHED) { dismissed.current = true; setProgress(null); }
          }}>
            <View style={st.overlay}>
              <View style={[st.publish, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                <View style={st.ring}>
                  <Svg width={80} height={80} style={st.ringSvg}>
                    <Circle cx={40} cy={40} r={34} stroke={theme.line} strokeWidth={6} fill="none" strokeLinecap="round" />
                    <Circle
                      cx={40}
                      cy={40}
                      r={34}
                      stroke={theme.brand}
                      strokeWidth={6}
                      fill="none"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 34}
                      strokeDashoffset={2 * Math.PI * 34 * (1 - progress / 100)}
                    />
                  </Svg>
                  <Text allowFontScaling={false} style={[st.ringPct, { color: theme.brand }]}>{progress}%</Text>
                </View>
                <Text allowFontScaling={false} style={[st.publishTitle, { color: theme.ink }]}>
                  {`Publishing your ${publishKind === 'reel' ? 'reel' : 'post'}…`}
                </Text>
                <Text allowFontScaling={false} style={[st.publishSub, { color: theme.muted }]}>
                  {progress < 100 ? 'Sending to your feed' : 'Published'}
                </Text>
                {escapable && progress < PUBLISHED && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { dismissed.current = true; setProgress(null); }}
                    style={({ pressed }) => [st.dismiss, { borderColor: theme.line }, pressed ? { borderColor: theme.ink } : null]}
                  >
                    <Text allowFontScaling={false} style={[st.dismissText, { color: theme.muted }]}>Keep editing, your draft stays here</Text>
                  </Pressable>
                )}
              </View>
            </View>
          </Modal>
        )}

        <Toast message={toast} floor={36 + band.foot} onClose={() => setToast('')} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  back: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '800' },
  queued: {
    width: 34, height: 34, borderRadius: 999, borderWidth: 1, overflow: 'visible',
    alignItems: 'center', justifyContent: 'center',
  },
  queuedN: {
    position: 'absolute', top: -3, right: -4, minWidth: 16, height: 16, borderRadius: 999,
    fontSize: 9.5, fontWeight: '800', textAlign: 'center', lineHeight: 16, paddingHorizontal: 3,
    overflow: 'hidden',
  },
  send: {
    paddingHorizontal: 22,
    paddingVertical: 8,
    borderRadius: 999,
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  sendText: { fontSize: 14, fontWeight: '700' },
  body: { paddingHorizontal: PAD, gap: 14, paddingTop: 16 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  authorCopy: { gap: 3 },
  authorName: { fontSize: 15, fontWeight: '700' },
  audience: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  audienceText: { fontSize: 11, fontWeight: '600' },
  audienceChev: { transform: [{ rotate: '90deg' }] },
  text: {
    minHeight: 120,
    fontSize: 16,
    lineHeight: 25,
    padding: 0,
    textAlignVertical: 'top',
  },
  emojiBar: { flexDirection: 'row', alignItems: 'center', marginTop: -2 },
  emojiBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipPlace: { gap: 5 },
  chipText: { fontSize: 12.5, fontWeight: '600' },
  chipX: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  media: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  cellBox: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  clip: { backgroundColor: SHELL, alignItems: 'center', justifyContent: 'center' },
  dur: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  durText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  remove: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  add: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  addWide: { height: 56, width: '100%', flexDirection: 'row', gap: 8 },
  addDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  addText: { fontSize: 12, fontWeight: '600' },
  upload: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  uploadName: { fontSize: 13, maxWidth: '40%' },
  track: { flex: 1, height: 6, borderRadius: 999, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 999 },
  uploadPct: { fontSize: 13, fontWeight: '700' },
  addons: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  addonsTitle: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 8,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  addonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  addonCopy: { flex: 1, gap: 1 },
  addonTitle: { fontSize: 14, fontWeight: '700' },
  addonSub: { fontSize: 12 },
  addonGo: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  chevWrap: { alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.6 },
  placeForm: { flexDirection: 'row', gap: 8, paddingTop: 4, paddingHorizontal: 14, paddingBottom: 10 },
  modeWrap: { gap: 8 },
  modeSeg: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  modeOpt: { flex: 1, borderRadius: 999, paddingVertical: 9, alignItems: 'center' },
  modeText: { fontSize: 12.5, fontWeight: '800' },
  modeNote: { fontSize: 11.5, lineHeight: 16 },
  placeInput: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  placeSave: { paddingHorizontal: 18, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  placeSaveText: { fontSize: 13, fontWeight: '700' },
  places: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingHorizontal: 14, paddingBottom: 14 },
  placeChip: { paddingVertical: 7, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1 },
  placeChipText: { fontSize: 12.5, fontWeight: '600' },
  moods: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4, paddingHorizontal: 14, paddingBottom: 14 },
  mood: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  moodEmoji: { fontSize: 22, lineHeight: 26 },
  moodLabel: { fontSize: 11.5, fontWeight: '600' },
  feedback: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    fontSize: 13,
    overflow: 'hidden',
  },
  footer: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
  },
  count: { fontSize: 12 },
  countWarn: { fontWeight: '700' },
  menu: {
    padding: 6,
    borderRadius: 14,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 16,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  menuCopy: { flex: 1 },
  menuTitle: { fontSize: 13, fontWeight: '700' },
  menuSub: { fontSize: 11, marginTop: 1 },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(8, 9, 12, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  publish: {
    alignItems: 'center',
    paddingHorizontal: 36,
    paddingVertical: 28,
    borderRadius: 20,
    borderWidth: 1,
    gap: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.2,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: 14 },
    elevation: 22,
  },
  ring: { width: 80, height: 80, alignItems: 'center', justifyContent: 'center' },
  ringSvg: { position: 'absolute', transform: [{ rotate: '-90deg' }] },
  ringPct: { position: 'absolute', fontSize: 17, fontWeight: '800' },
  publishTitle: { fontSize: 15, marginTop: 8, textAlign: 'center' },
  publishSub: { fontSize: 12 },
  dismiss: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
  },
  dismissText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
