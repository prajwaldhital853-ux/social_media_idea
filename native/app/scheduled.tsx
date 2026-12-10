import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dimensions, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from '../components/Chrome';
import FeedSkeleton, { ShimmerClock, SkeletonBar } from '../components/FeedSkeleton';
import Icon from '../components/Icon';
import MenuSheet from '../components/MenuSheet';
import ScheduleSteps from '../components/ScheduleSteps';
import { useApp } from '../lib/AppContext';
import { useConfirm } from '../lib/ConfirmHost';
import { ApiError, mediaUrl } from '../lib/api';
import {
  cancelQueueItem, editQueueItem, farthestMs, fetchQueue, releaseQueueItem,
  soonestMs, waitLabel, whenLabel, type QueueAnswer, type ScheduledRow,
} from '../lib/schedule';
import useAppWake from '../lib/useAppWake';

/**
 * The waiting shelf, card for card from the site's `/scheduled`: what is still on the
 * clock first, then what the clock already answered.
 *
 * The rows live on the server, not here, which is the entire reason the feature works:
 * closing the app changes nothing about the minute a post goes out. The list is therefore
 * re-read on arrival, on wake and on its own beat, so a post that published while the phone
 * was in a pocket is found already live rather than still wearing the "Queued" chip.
 */

const SIDE = 14;
/** The same beat the web shelf keeps, so a row flips within half a minute of going out. */
const BEAT = 30000;

const EMPTY: QueueAnswer = {
  rows: [], nextCursor: null, hasMore: false,
  open: 0, ceiling: 3, minLeadMinutes: 15, maxDays: 90,
};

const STATUS: Record<string, string> = {
  queued: 'Queued', sending: 'Sending', published: 'Published', failed: 'Did not go out',
};

/** Seven day cells wide inside a card that carries 13px and a box that carries 12px. */
const schedCell = Math.max(28, Math.min(42,
  Math.floor((Math.min(Dimensions.get('window').width, 560) - SIDE * 2 - 26 - 24 - 36) / 7)));

/** The server's own refusal, which is always more useful than a generic one. */
const refused = (err: unknown, fallback: string) =>
  (err instanceof ApiError && err.detail) ? err.detail : fallback;

export default function ScheduledScreen() {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const confirm = useConfirm();

  const [queue, setQueue] = useState<QueueAnswer>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [olderBusy, setOlderBusy] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [moving, setMoving] = useState('');
  const [draft, setDraft] = useState(0);
  const [range, setRange] = useState({ first: soonestMs(15), last: farthestMs(90) });
  const [toast, setToast] = useState('');

  const gen = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** History below the first page is on screen, so a beat's re-read must not drop it. */
  const paged = useRef(false);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  /** One page from the head of the queue.
   *
   *  A pull the reader asked for by hand starts the reading over; the beat, the focus and the
   *  wake only bring the head up to date and leave the pages below it where they are, because
   *  the shelf is the only thing on the screen they had scrolled to. */
  const pull = useCallback(async (settling: boolean) => {
    const mine = gen.current;
    if (settling) paged.current = false;
    if (settling) setRefreshing(true);
    const answer = await fetchQueue();
    if (mine !== gen.current) return;
    setQueue((prev) => (settling || !paged.current ? answer : {
      ...answer,
      rows: [...answer.rows, ...prev.rows.filter(row => !answer.rows.some(x => x.id === row.id))],
      nextCursor: prev.nextCursor,
      hasMore: prev.hasMore,
    }));
    setLoaded(true);
    setRefreshing(false);
  }, []);

  const older = useCallback(async (from: string | null) => {
    if (!from || olderBusy) return;
    setOlderBusy(true);
    const answer = await fetchQueue(from);
    paged.current = true;
    setQueue((prev) => ({
      ...prev,
      rows: [...prev.rows, ...answer.rows.filter(row => !prev.rows.some(x => x.id === row.id))],
      // A page that came back with nothing has said nothing about where the list ends, so the
      // shelf keeps its place and the next tap asks the same question again.
      nextCursor: answer.rows.length ? answer.nextCursor : prev.nextCursor,
      hasMore: answer.rows.length ? answer.hasMore : prev.hasMore,
      open: answer.open,
      ceiling: answer.ceiling,
    }));
    setOlderBusy(false);
  }, [olderBusy]);

  useEffect(() => {
    if (!me) return undefined;
    void pull(false);
    const beat = setInterval(() => { void pull(false); }, BEAT);
    return () => { clearInterval(beat); gen.current += 1; };
  }, [me, pull]);

  useFocusEffect(useCallback(() => { void pull(false); }, [pull]));

  const wokeAt = useAppWake();
  useEffect(() => {
    if (!wokeAt) return;
    void pull(false);
  }, [wokeAt, pull]);

  const openMove = (row: ScheduledRow) => {
    const first = soonestMs(queue.minLeadMinutes);
    const next = Math.max(row.at, first);
    setRange({ first, last: farthestMs(queue.maxDays) });
    setDraft(next);
    setMoving(moving === row.id ? '' : row.id);
  };

  const commitMove = async (row: ScheduledRow) => {
    const first = soonestMs(queue.minLeadMinutes);
    if (draft < first) {
      showToast('That minute has already gone by. Pick a later time.');
      return;
    }
    try {
      const next = await editQueueItem(row.id, { publishAt: draft });
      setQueue((prev) => ({
        ...prev,
        rows: prev.rows.map(r => (r.id === next.id ? next : r)),
      }));
      setMoving('');
      showToast(`Scheduled for ${whenLabel(next.at)}, Nepal time.`);
    } catch (err) {
      showToast(refused(err, 'The time could not be changed.'));
    }
  };

  const release = (row: ScheduledRow) => {
    confirm.ask('Publish this post now instead of waiting for its minute?', async () => {
      try {
        const next = await releaseQueueItem(row.id);
        setQueue((prev) => ({ ...prev, rows: prev.rows.map(r => (r.id === next.id ? next : r)) }));
        showToast(next.status === 'published' ? 'Published.' : (next.detail || 'It could not go out yet.'));
        void pull(false);
      } catch (err) {
        showToast(refused(err, 'The post could not be published.'));
      }
    }, 16);
  };

  const remove = (row: ScheduledRow) => {
    confirm.ask('Cancel this scheduled post? The draft is dropped and its slot frees up.', async () => {
      try {
        await cancelQueueItem(row.id);
        setQueue((prev) => ({ ...prev, rows: prev.rows.filter(r => r.id !== row.id) }));
        if (moving === row.id) setMoving('');
        showToast('Cancelled.');
        void pull(false);
      } catch (err) {
        showToast(refused(err, 'The post could not be cancelled.'));
      }
    }, 16);
  };

  const waiting = queue.rows.filter(r => r.status === 'queued' || r.status === 'sending');
  const decided = queue.rows.filter(r => r.status === 'published' || r.status === 'failed');
  const slotsLeft = Math.max(0, queue.ceiling - queue.open);

  const card = (row: ScheduledRow, decidedRow: boolean) => {
    const shot = row.media[0];
    const live = row.status === 'sending';
    return (
      <View key={row.id} style={[st.card, { borderColor: theme.line, backgroundColor: theme.paper }]}>
        <View style={st.head}>
          {!!shot && (
            <View style={[st.thumb, { borderColor: theme.line, backgroundColor: theme.surface }]}>
              {shot.kind === 'video' ? (
                <Icon name="video" size={17} color={theme.muted} />
              ) : (
                <Image source={{ uri: mediaUrl(shot.url) || shot.url }} style={st.shot} resizeMode="cover" />
              )}
            </View>
          )}
          <View style={st.headCopy}>
            <Text allowFontScaling={false} style={[st.when, { color: theme.ink }]}>{whenLabel(row.at)}</Text>
            <Text allowFontScaling={false} style={[st.wait, { color: theme.muted }]}>
              {decidedRow ? (row.status === 'published' ? 'Went out' : 'Never went out') : waitLabel(row.at)}
            </Text>
          </View>
          <View style={[st.chip, {
            borderColor: row.status === 'failed' ? theme.brand : live ? theme.amber : theme.line,
            backgroundColor: row.status === 'failed' ? theme.brandTint : live ? 'rgba(253,160,65,0.16)' : theme.surface,
          }]}>
            <Text allowFontScaling={false} style={[st.chipText, {
              color: row.status === 'failed' ? theme.brand : live ? theme.amber : theme.muted,
            }]}
            >
              {STATUS[row.status] || row.status}
            </Text>
          </View>
        </View>

        {!!row.text && (
          <Text allowFontScaling={false} numberOfLines={4} style={[st.text, { color: theme.ink }]}>
            {row.text}
          </Text>
        )}
        {row.media.length > 1 && (
          <Text allowFontScaling={false} style={[st.more, { color: theme.muted }]}>
            {`+${row.media.length - 1} more ${row.media.length === 2 ? 'file' : 'files'}`}
          </Text>
        )}
        {!!row.detail && (
          <Text allowFontScaling={false} style={[st.detail, { color: theme.brand }]}>
            {row.detail}
          </Text>
        )}
        {row.holds > 0 && row.status === 'queued' && (
          <Text allowFontScaling={false} style={[st.more, { color: theme.muted }]}>
            {`The site is retrying this one. Attempt ${row.holds + 1}.`}
          </Text>
        )}

        {moving === row.id && !decidedRow && (
          <View style={st.move}>
            <ScheduleSteps
              value={draft}
              min={range.first}
              max={range.last}
              onChange={setDraft}
              onConfirm={() => { void commitMove(row); }}
              onCancel={() => setMoving('')}
              confirmLabel="Save this time"
              cell={schedCell}
            />
          </View>
        )}

        <View style={st.actions}>
          {!decidedRow && moving !== row.id && (
            <Pressable
              accessibilityRole="button"
              disabled={live}
              onPress={() => openMove(row)}
              style={({ pressed }) => [st.ghost, {
                borderColor: pressed ? theme.ink : theme.line,
                opacity: live ? 0.45 : 1,
              }]}
            >
              <Text allowFontScaling={false} style={[st.ghostText, { color: theme.muted }]}>Change time</Text>
            </Pressable>
          )}
          {!decidedRow && (
            <Pressable
              accessibilityRole="button"
              disabled={live}
              onPress={() => release(row)}
              style={({ pressed }) => [st.ghost, {
                borderColor: pressed ? theme.ink : theme.line,
                opacity: live ? 0.45 : 1,
              }]}
            >
              <Text allowFontScaling={false} style={[st.ghostText, { color: theme.muted }]}>Publish now</Text>
            </Pressable>
          )}
          {row.status === 'published' && !!row.postId && (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push(`/post/${row.postId}`)}
              style={({ pressed }) => [st.ghost, { borderColor: pressed ? theme.ink : theme.line }]}
            >
              <Text allowFontScaling={false} style={[st.ghostText, { color: theme.muted }]}>See the post</Text>
            </Pressable>
          )}
          {!decidedRow && (
            <Pressable
              accessibilityRole="button"
              onPress={() => remove(row)}
              style={({ pressed }) => [st.bad, { borderColor: pressed ? theme.brand : theme.line }]}
            >
              <Text allowFontScaling={false} style={[st.badText, { color: theme.brand }]}>Cancel</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={[st.screen, { backgroundColor: theme.surface }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => router.push('/notifications')}
      />

      <View style={[st.header, { borderBottomColor: theme.line, backgroundColor: theme.paper }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => (router.canGoBack() ? router.back() : router.push('/feed'))}
          style={st.headerBack}
          hitSlop={8}
        >
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <View style={st.headerCopy}>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.headerTitle, { color: theme.ink }]}>Scheduled</Text>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.headerSub, { color: theme.muted }]}>
            {loaded
              ? `${queue.open} of ${queue.ceiling} in use · Nepal time`
              : 'Your posts that have not gone out yet'}
          </Text>
        </View>
        <View style={st.headerSpacer} />
      </View>

      <ScrollView
        style={st.fill}
        contentContainerStyle={[st.scroll, { paddingHorizontal: SIDE, paddingBottom: BOTTOM_BAR + insets.bottom + 24 }]}
        keyboardShouldPersistTaps="always"
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { gen.current += 1; void pull(true); }}
            tintColor={theme.brand}
          />
        )}
      >
        {!loaded ? (
          <ShimmerClock>
            <View style={st.skel}>
              {[0, 1].map((i) => (
                <View key={i} style={[st.card, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                  <SkeletonBar width="46%" height={14} />
                  <SkeletonBar width="72%" height={12} />
                  <SkeletonBar width="100%" height={44} />
                </View>
              ))}
            </View>
          </ShimmerClock>
        ) : (
          <>
            <View style={st.composer}>
              <Text allowFontScaling={false} style={[st.composerNote, { color: theme.muted }]}>
                {slotsLeft
                  ? `A post goes out about a minute after the time you pick, with the app closed. ${slotsLeft} of ${queue.ceiling} slots free.`
                  : `All ${queue.ceiling} slots are waiting. Cancel one to schedule another.`}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/create')}
                style={({ pressed }) => [st.newBtn, {
                  backgroundColor: theme.brand,
                  opacity: pressed ? 0.86 : 1,
                }]}
              >
                <Text allowFontScaling={false} style={[st.newText, { color: theme.onBrand }]}>
                  {waiting.length ? 'Schedule another post' : 'Schedule a post'}
                </Text>
              </Pressable>
            </View>

            {!!waiting.length && (
              <>
                <Text allowFontScaling={false} style={[st.section, { color: theme.muted }]}>Waiting</Text>
                {waiting.map(row => card(row, false))}
              </>
            )}
            {!!decided.length && (
              <>
                <Text allowFontScaling={false} style={[st.section, { color: theme.muted }]}>Already answered</Text>
                {decided.map(row => card(row, true))}
              </>
            )}
            {queue.hasMore && (
              <Pressable
                accessibilityRole="button"
                disabled={olderBusy}
                onPress={() => { void older(queue.nextCursor); }}
                style={({ pressed }) => [st.moreBtn, {
                  borderColor: pressed ? theme.ink : theme.line,
                  opacity: olderBusy ? 0.55 : 1,
                }]}
              >
                <Text allowFontScaling={false} style={[st.moreText, { color: theme.muted }]}>{t('loadMore')}</Text>
              </Pressable>
            )}
            {!waiting.length && !decided.length && (
              <View style={[st.empty, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                <Icon name="calendar" size={22} color={theme.muted} />
                <Text allowFontScaling={false} style={[st.emptyTitle, { color: theme.ink }]}>Nothing waiting</Text>
                <Text allowFontScaling={false} style={[st.emptySub, { color: theme.muted }]}>
                  Write a post, tap Schedule and pick a minute. The server posts it then, whether or not the app is open.
                </Text>
              </View>
            )}
          </>
        )}
      </ScrollView>

      <BottomNav
        active=""
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/video') { router.push('/video'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/feed'); return; }
          router.push(key);
        }}
      />
      <MenuSheet
        open={drawer}
        onClose={() => setDrawer(false)}
        onToast={showToast}
        onSignedOut={() => { gen.current += 1; paged.current = false; setQueue(EMPTY); setLoaded(false); }}
      />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  scroll: { gap: 10, paddingTop: 12 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  headerBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, gap: 2 },
  headerTitle: { fontSize: 16.5, fontWeight: '800' },
  headerSub: { fontSize: 11.5 },
  headerSpacer: { width: 36 },
  composer: { gap: 10, paddingBottom: 4 },
  composerNote: { fontSize: 12.5, lineHeight: 18 },
  newBtn: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  newText: { fontSize: 13.5, fontWeight: '700' },
  section: {
    fontSize: 11, fontWeight: '800', letterSpacing: 0.4,
    marginTop: 8, marginBottom: 2, textTransform: 'uppercase',
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 9,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: {
    width: 44,
    height: 44,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  shot: { width: 44, height: 44 },
  headCopy: { flex: 1, gap: 2 },
  when: { fontSize: 13.5, fontWeight: '700' },
  wait: { fontSize: 11.5 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  chipText: { fontSize: 10.5, fontWeight: '700' },
  text: { fontSize: 13.5, lineHeight: 19 },
  more: { fontSize: 11.5 },
  detail: { fontSize: 12, lineHeight: 17 },
  move: { gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  ghost: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7 },
  ghostText: { fontSize: 12, fontWeight: '600' },
  moreBtn: {
    alignSelf: 'center', borderWidth: 1, borderRadius: 999,
    paddingHorizontal: 20, paddingVertical: 10, marginTop: 6,
  },
  moreText: { fontSize: 12.5, fontWeight: '700' },
  bad: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7 },
  badText: { fontSize: 12, fontWeight: '600' },
  empty: { borderRadius: 16, borderWidth: 1, padding: 20, gap: 8, alignItems: 'center' },
  emptyTitle: { fontSize: 14.5, fontWeight: '800' },
  emptySub: { fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  skel: { gap: 10 },
});
