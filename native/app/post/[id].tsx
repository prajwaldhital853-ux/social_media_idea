import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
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

/**
 * One post on its own page, the way the site's /post/[id] reads: a bar with the back
 * arrow and "<author>'s post", the post itself at full width, and the whole thread of
 * comments underneath it — not a sheet laid over the feed.
 */
export default function PostScreen() {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Number(params.id || 0);

  const [post, setPost] = useState<Post | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [toast, setToast] = useState('');
  const [keyboard, setKeyboard] = useState(0);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', e => setKeyboard(e.endCoordinates?.height || 0));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => { shown.remove(); hidden.remove(); };
  }, []);

  const pull = useCallback(() => {
    if (!id) { setState('missing'); return; }
    setState('loading');
    api.get<Record<string, unknown>>(`/api/posts/${id}/`)
      .then(row => {
        setPost(mapPost(row));
        setState('ready');
      })
      .catch((err) => {
        setState(err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 401) ? 'missing' : 'error');
      });
  }, [id]);

  useEffect(() => {
    if (me) void readSaves();
    pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !!me]);

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/feed');
  };

  /**
   * The comments button on the card used to open a sheet over the feed; here the thread
   * is already on the page, so the button carries the reader down to it instead.
   */
  const [threadY, setThreadY] = useState(420);
  const openThread = () => scroll.current?.scrollTo({ y: Math.max(0, threadY - 62), animated: true });

  // The compose bar sits at the foot of a long page: when the keys arrive the reader is
  // taken there, which is what the site's own scroll-into-view does on focus.
  useEffect(() => {
    if (!keyboard) return;
    const at = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(at);
  }, [keyboard]);

  return (
    <View style={[s.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />

      <View style={[s.bar, { borderBottomColor: theme.line }]}>
        <Pressable onPress={back} hitSlop={10} style={s.back} accessibilityRole="button" accessibilityLabel={t('back')}>
          <Icon name="back" size={24} color={theme.ink} />
        </Pressable>
        <Text allowFontScaling={false} numberOfLines={1} style={[s.title, { color: theme.ink }]}>
          {post && post.status === 'live' ? `${post.name}'s post` : 'Post'}
        </Text>
        <View style={s.spacer} />
      </View>

      <ScrollView
        ref={scroll}
        style={s.scroll}
        contentContainerStyle={[s.body, { paddingBottom: Math.max(insets.bottom + 24, keyboard + 12) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
        {state === 'loading' && (
          <ShimmerClock>
            <FeedSkeleton />
          </ShimmerClock>
        )}
        {state === 'error' && (
          <View style={s.note}>
            <Text style={[s.noteText, { color: theme.muted }]}>{t('postFailed')}</Text>
            <Pressable onPress={pull} style={[s.ghost, { borderColor: theme.line }]} accessibilityRole="button">
              <Text style={[s.ghostText, { color: theme.ink }]}>{t('retry')}</Text>
            </Pressable>
          </View>
        )}
        {state === 'missing' && (
          <View style={s.note}>
            <Text style={[s.noteText, { color: theme.muted }]}>{t('unavailable')}</Text>
          </View>
        )}
        {post && state === 'ready' && (
          <>
            <PostCard
              post={post}
              featured
              onOpenThread={openThread}
              onToast={showToast}
              onNeedSignIn={() => router.push('/')}
              onBlock={back}
            />
            <View
              onLayout={e => setThreadY(Math.round(e.nativeEvent.layout.y))}
              style={s.thread}
            >
              <CommentSheet
                presentation="page"
                postId={post.id}
                total={post.commentCount}
                mix={mixOf(post.reactionKinds, post.media.map((_, i) => post.mediaKinds[i] || {}))}
                reactionCount={post.likeCount}
                myReaction={post.myReaction}
                onToast={showToast}
              />
            </View>
          </>
        )}
      </ScrollView>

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
  title: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '800' },
  spacer: { width: 38 },
  scroll: { flex: 1 },
  body: { paddingBottom: 24 },
  thread: { paddingBottom: 6 },
  note: { alignItems: 'center', gap: 12, paddingVertical: 40, paddingHorizontal: 20 },
  noteText: { fontSize: 14, textAlign: 'center' },
  ghost: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 9 },
  ghostText: { fontSize: 13, fontWeight: '600' },
});
