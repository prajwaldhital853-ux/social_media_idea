import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CommentSheet from '../../components/CommentSheet';
import FeedSkeleton from '../../components/FeedSkeleton';
import Icon from '../../components/Icon';
import PostCard from '../../components/PostCard';
import { ShimmerClock } from '../../components/FeedSkeleton';
import { Toast } from '../../components/Chrome';
import { useApp } from '../../lib/AppContext';
import { ApiError, api } from '../../lib/api';
import { mapPost, mixOf, type Post } from '../../lib/feed';
import { readSaves } from '../../lib/graph';
import { takePostDraft } from '../../lib/draftMedia';
import useAppWake from '../../lib/useAppWake';

/**
 * One post on its own page, the way the site's /post/[id] reads: a bar with the back
 * arrow and "<author>'s post", the post at full width, and the whole thread of comments
 * underneath it, not a sheet laid over the feed.
 *
 * The bar and the compose box hold still and only the middle moves, which is the shape
 * the site gives this page. The post rides at the head of the thread's own scroller so
 * the two travel as one column, and the box stays at the foot of the screen where the
 * thumb already is.
 */
export default function PostScreen() {
  const { me, mode, theme, t, suspensionLock } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id || 0);

  const [post, setPost] = useState<Post | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [toast, setToast] = useState('');
  const [focus, setFocus] = useState(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const pull = useCallback((quiet?: boolean) => {
    if (!id) { setState('missing'); return; }
    // A re-read that keeps the page on screen. Waking the app is not a new visit, and a
    // post that flashes back to a skeleton for the length of one request is a post the
    // reader thinks they have lost.
    if (!quiet) setState('loading');
    api.get<Record<string, unknown>>(`/api/posts/${id}/`)
      .then(row => {
        setPost(mapPost(row));
        setState('ready');
      })
      .catch((err) => {
        if (quiet) return;
        setState(err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401) ? 'missing' : 'error');
      });
  }, [id]);

  useEffect(() => {
    if (me) void readSaves();
    pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, me?.id]);

  // The site re-reads its screen when the tab wakes; this is the same answer for the
  // same moment, and it is what keeps the thread's heading and the card's tally from
  // carrying a number the server left behind.
  const wokeAt = useAppWake();
  useEffect(() => {
    if (wokeAt) pull(true);
  }, [wokeAt, pull]);

  // The card here is the whole post, so the row the composer saved lands on it at once,
  // the way the site's `merge` rewrites the row its own page is reading.
  useFocusEffect(useCallback(() => {
    const edited = takePostDraft();
    if (!edited) return;
    setPost(edited.row);
    showToast(edited.line);
  }, [showToast]));

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/feed');
  };

  /** The card's Comment button has no panel to open here, so it hands over the caret. */
  const openThread = () => setFocus(n => n + 1);

  // The thread under a suspended post has nowhere to write, and the sentence stands in
  // for the box, exactly as it does on the site's post page.
  const hold = post ? (suspensionLock('post', post.status)?.msg ?? null) : null;

  return (
    <View style={[s.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />

      {/* The site gives this bar 6px over the status bar's own height, and holds it still. */}
      <View style={[s.bar, { paddingTop: insets.top + 6, borderBottomColor: theme.line }]}>
        <Pressable onPress={back} hitSlop={10} style={s.back} accessibilityRole="button" accessibilityLabel={t('back')}>
          <Icon name="back" size={24} color={theme.ink} />
        </Pressable>
        <View style={s.titleWrap}>
          <Icon name="edit" size={12} color={theme.titleLink} />
          <Text allowFontScaling={false} numberOfLines={1} style={[s.title, { color: theme.titleLink }]}>
            {post && post.status === 'live' ? `${post.name}'s post` : 'Post'}
          </Text>
        </View>
        <View style={s.spacer} />
      </View>

      {post && state === 'ready' ? (
        <CommentSheet
          presentation="page"
          postId={post.id}
          total={post.commentCount}
          mix={mixOf(post.reactionKinds, post.media.map((_, i) => post.mediaKinds[i] || {}))}
          reactionCount={post.likeCount}
          myReaction={post.myReaction}
          onToast={showToast}
          focusSignal={focus}
          hold={hold}
          threadHeader={(
            <PostCard
              post={post}
              featured
              onOpenThread={openThread}
              onToast={showToast}
              onNeedSignIn={() => router.push('/')}
              onBlock={back}
              onDeleted={back}
            />
          )}
        />
      ) : (
        <View style={s.body}>
          {state === 'loading' && (
            <ShimmerClock>
              <FeedSkeleton />
            </ShimmerClock>
          )}
          {state === 'error' && (
            <View style={s.note}>
              <Text style={[s.noteText, { color: theme.muted }]}>{t('postFailed')}</Text>
              <Pressable onPress={() => pull()} style={[s.ghost, { borderColor: theme.line }]} accessibilityRole="button">
                <Text style={[s.ghostText, { color: theme.ink }]}>{t('retry')}</Text>
              </Pressable>
            </View>
          )}
          {state === 'missing' && (
            <View style={s.note}>
              <Text style={[s.noteText, { color: theme.muted }]}>{t('unavailable')}</Text>
            </View>
          )}
        </View>
      )}

      <Toast message={toast} floor={0} onClose={() => setToast('')} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 52,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  back: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  // A page title, not card furniture: small, blue, carrying a pencil mark, the way the
  // site paints the author line above the card.
  titleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  title: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  spacer: { width: 38 },
  body: { flex: 1 },
  note: { alignItems: 'center', gap: 12, paddingVertical: 40, paddingHorizontal: 20 },
  noteText: { fontSize: 14, textAlign: 'center' },
  ghost: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9 },
  ghostText: { fontSize: 13, fontWeight: '600' },
});
