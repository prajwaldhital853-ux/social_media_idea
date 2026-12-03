import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Easing, FlatList, Image, Modal, Pressable, StyleSheet, Text, View,
} from 'react-native';
import Icon from './Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { fmtDur, type MediaCell, type Post, type ReactionKind } from '../lib/feed';
import ReactionBar from './ReactionBar';
import CommentSheet from './CommentSheet';

/**
 * The whole-screen gallery the site puts a tap on a picture into: the photo keeps
 * its own shape on a dark plate, the reader swipes sideways one picture at a time,
 * and the pill under it carries the same three answers the card does. The arrows
 * the desk gets are hidden on a phone by the site's own stylesheet, so a swipe is
 * the only way along here too.
 */

interface Tally {
  count: number;
  mix: ReactionKind[];
  mine?: ReactionKind;
}

interface Props {
  post: Post;
  index: number;
  tally: (index: number) => Tally;
  media: MediaCell[];
  onReact: (index: number, kind: ReactionKind) => void;
  /** A word left on one picture is a comment on the post as well. */
  onComment: (index: number, delta: number) => void;
  signedIn: boolean;
  onNeedSignIn: () => void;
  onShare: (index: number) => void;
  onOpenClip: (index: number) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

const PLATE = '#0B0C0F';
const TOP = 56;
const FOOT = 100;

export default function MediaViewer({
  post, index: startAt, tally, media, onReact, onComment, signedIn, onNeedSignIn, onShare, onOpenClip, onClose, onToast,
}: Props) {
  const { theme, t, suspensionLock } = useApp();
  const insets = useSafeAreaInsets();
  const screen = Dimensions.get('window');
  // The plate is the same row the card holds: a person reading their own suspended
  // post sees the picture but reaches nothing on it.
  const suspOff = suspensionLock('post', post.status);
  const hold = suspOff?.msg ?? null;
  const held = () => {
    if (!suspOff) return false;
    onToast(suspOff.msg);
    return true;
  };
  const [index, setIndex] = useState(Math.max(0, Math.min(startAt, media.length - 1)));
  const [thread, setThread] = useState<number | null>(null);
  const [added, setAdded] = useState<Record<number, number>>({});
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 180, easing: Easing.out(Easing.ease), useNativeDriver: true }).start();
  }, [fade]);

  const settled = useCallback((x: number) => {
    const next = Math.max(0, Math.min(Math.round(x / screen.width), media.length - 1));
    setIndex(prev => (prev === next ? prev : next));
  }, [media.length, screen.width]);

  if (!media.length) {
    return (
      <Modal visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
        <View style={s.plate}>
          <Text style={s.unavailable}>This media is not available.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={onClose} style={s.close}>
            <Icon name="x" size={22} color="#FFFFFF" />
          </Pressable>
        </View>
      </Modal>
    );
  }

  const commentTotal = (i: number) => (media[i]?.commentCount ?? 0) + (added[i] || 0);
  const now = tally(Math.min(index, media.length - 1));

  return (
    <Modal visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[s.plate, { opacity: fade }]}>
        <FlatList
          data={media}
          keyExtractor={(item, i) => `${item.kind}-${item.id}-${i}`}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={(_, i) => ({ length: screen.width, offset: screen.width * i, index: i })}
          onMomentumScrollEnd={e => settled(e.nativeEvent.contentOffset.x)}
          contentContainerStyle={s.strip}
          renderItem={({ item, index: i }) => (
            <View style={[s.slide, { paddingTop: TOP + insets.top, paddingBottom: FOOT + insets.bottom, width: screen.width }]}>
              {item.kind === 'video' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Play this clip"
                  onPress={() => onOpenClip(i)}
                  style={[s.clip, { backgroundColor: '#000000' }]}
                >
                  <View style={s.play}>
                    <Icon name="play" size={30} color="#FFFFFF" />
                  </View>
                  {!!item.duration && (
                    <View style={s.hud}>
                      <Text allowFontScaling={false} style={s.duration}>{fmtDur(item.duration)}</Text>
                    </View>
                  )}
                </Pressable>
              ) : item.src ? (
                <Animated.View style={[s.frame, { transform: [{ scale: fade.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }] }]}>
                  <Image source={{ uri: item.src }} style={s.photo} resizeMode="contain" accessibilityLabel={`Photo ${i + 1} of ${media.length}`} />
                </Animated.View>
              ) : (
                <View style={s.frame}>
                  <Icon name="photo" size={34} color="rgba(255,255,255,0.5)" />
                </View>
              )}
            </View>
          )}
        />

        {/* The bar the site paints over the top of the plate. */}
        <View style={[s.bar, { paddingTop: insets.top + 10, paddingHorizontal: 14 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('backFeed')}
            onPress={onClose}
            style={({ pressed }) => [s.back, { backgroundColor: pressed ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.14)' }]}
          >
            <Icon name="back" size={22} color="#FFFFFF" />
          </Pressable>
          <View style={s.count}>
            <Text allowFontScaling={false} style={s.countText}>{index + 1} / {media.length}</Text>
          </View>
        </View>

        {media.length > 1 && media.length <= 10 && (
          <View style={[s.dots, { bottom: 78 + insets.bottom }]} pointerEvents="none">
            {media.map((_, i) => (
              <View key={i} style={[s.dot, i === index ? s.dotOn : null]} />
            ))}
          </View>
        )}

        <View style={[s.pill, { bottom: 14 + insets.bottom }]}>
          <ReactionBar
            onDark
            small
            showMix
            signedIn={signedIn}
            kind={now.mine}
            count={now.count}
            mix={now.mix}
            lock={suspOff}
            onToast={onToast}
            onReact={kind => onReact(index, kind)}
            onNeedSignIn={onNeedSignIn}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Comment on ${media[index]?.kind === 'video' ? 'video' : 'photo'} ${index + 1}`}
            onPress={() => { if (held()) return; setThread(index); }}
            style={({ pressed }) => [s.tab, { opacity: suspOff ? 0.45 : pressed ? 0.7 : 1 }]}
          >
            <Icon name="comment" size={24} color="#FFFFFF" />
            {commentTotal(index) > 0 && (
              <Text allowFontScaling={false} style={s.tabCount}>{commentTotal(index)}</Text>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('share')}
            onPress={() => { if (held()) return; onShare(index); }}
            style={({ pressed }) => [s.tab, { opacity: suspOff ? 0.45 : pressed ? 0.7 : 1 }]}
          >
            <Icon name="share" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        {thread !== null && media[thread] && (
          <CommentSheet
            postId={post.id}
            mediaIndex={thread}
            hold={hold}
            total={commentTotal(thread)}
            mix={tally(thread).mix}
            reactionCount={tally(thread).count}
            myReaction={tally(thread).mine}
            onReact={kind => onReact(thread, kind)}
            onCount={(delta) => {
              setAdded(prev => ({ ...prev, [thread]: (prev[thread] || 0) + delta }));
              onComment(thread, delta);
            }}
            onClose={() => setThread(null)}
            onToast={onToast}
          />
        )}
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  plate: { flex: 1, backgroundColor: PLATE },
  strip: { flexGrow: 1 },
  close: {
    position: 'absolute',
    top: 54,
    right: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  unavailable: {
    position: 'absolute',
    top: '50%',
    left: 24,
    right: 24,
    textAlign: 'center',
    color: 'rgba(255,255,255,0.8)',
    fontSize: 14,
  },
  slide: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  frame: { width: '100%', flex: 1, alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  clip: { width: '100%', flex: 1, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  play: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(15,20,25,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hud: { position: 'absolute', left: 12, bottom: 14 },
  duration: {
    backgroundColor: 'rgba(0,0,0,0.75)',
    color: '#FFFFFF',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    fontSize: 12,
    fontWeight: '500',
  },
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 18,
  },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  count: {
    marginLeft: 'auto',
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  countText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dots: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.35)' },
  dotOn: { backgroundColor: '#FFFFFF', transform: [{ scale: 1.35 }] },
  pill: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  tabCount: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
});
