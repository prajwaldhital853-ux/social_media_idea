import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Easing, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import {
  Comment, REACTIONS, ReactionKind, ago, capWords, compact, mapComment, num, reactionEmoji, WORD_CHARS,
} from '../lib/feed';
import Avatar from './Avatar';
import Icon from './Icon';
import { ReactionArt } from './Icon';
import VerifiedBadge from './VerifiedBadge';
import NoticeBanner from './NoticeBanner';
import ReportSheet from './ReportSheet';

const SUGGESTIONS = ['Nice!', 'Beautiful!', 'Congrats!', 'Love this!', 'Amazing!', 'So good!', 'Well done!'];
const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨',
  '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺',
  '😤', '🤯', '😋', '😘', '😜', '🤗'];

// `.comment-mention` — the name a reply is aimed at, worn blue rather than bold.
const MENTION = /(@[\w]+)/g;
const MENTION_LIGHT = '#1D6FD6';
const MENTION_DARK = '#7DB8FF';

function Mentioned({ text }: { text: string }) {
  const { mode } = useApp();
  const blue = mode === 'dark' ? MENTION_DARK : MENTION_LIGHT;
  return (
    <>
      {text.split(MENTION).map((part, i) => (
        part.startsWith('@')
          ? <Text key={i} style={{ color: blue, fontWeight: '600' }}>{part}</Text>
          : <Text key={i}>{part}</Text>
      ))}
    </>
  );
}

/** The piece of the thread the site fades and slides into place: `threadReplies`, `replyBannerIn`. */
function Appear({
  from = 4, duration = 200, style, children,
}: {
  from?: number;
  duration?: number;
  style?: React.ComponentProps<typeof View>['style'];
  children: React.ReactNode;
}) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [v, duration]);
  return (
    <Animated.View
      style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}

/** The chevron on "View replies", which the site turns through 180 degrees over 220ms. */
function ChevDown({ open, color, size = 14 }: { open: boolean; color: string; size?: number }) {
  const turn = useRef(new Animated.Value(open ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(turn, { toValue: open ? 1 : 0, duration: 220, easing: Easing.inOut(Easing.quad), useNativeDriver: true }).start();
  }, [open, turn]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '180deg'] }) }] }}
    >
      <Icon name="down" size={size} color={color} />
    </Animated.View>
  );
}

interface Props {
  postId: number;
  /** Set when the thread belongs to one picture of a post. */
  mediaIndex?: number;
  /** The tally the card wears, so the sheet opens already saying the same number. */
  total: number;
  mix: ReactionKind[];
  reactionCount: number;
  myReaction?: ReactionKind;
  onReact: (kind: ReactionKind) => void;
  /** Moves the card's own bubble when a comment lands or goes away. */
  onCount: (delta: number) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * The thread, as the site opens it: a sheet that fades up over the card, holds
 * its own scroll, and keeps the compose bar above the keyboard.
 *
 * Replies are pulled one thread at a time rather than with the page, because a
 * long argument under one comment would otherwise push the rest of the stream
 * off the screen.
 */
export default function CommentSheet({
  postId, mediaIndex, total, mix, reactionCount, myReaction, onReact, onCount, onClose, onToast,
}: Props) {
  const { theme, me, lang, mode, t } = useApp();
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState<Comment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [count, setCount] = useState(total);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: number; name: string } | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [menu, setMenu] = useState<number | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [likes, setLikes] = useState<Record<number, { kind?: ReactionKind; n: number }>>({});
  const [threads, setThreads] = useState<Record<number, Comment[]>>({});
  const [openThread, setOpenThread] = useState<Record<number, boolean>>({});

  const [keyboard, setKeyboard] = useState(0);
  const [closing, setClosing] = useState(false);
  const rise = useRef(new Animated.Value(0));
  const shade = useRef(new Animated.Value(0));
  const kb = useRef(new Animated.Value(0)).current;
  const box = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const live = useRef(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const targetId = String(postId);

  /**
   * The sheet rides the keyboard instead of waiting for it. A plain state change moved
   * the whole thread in one jump the frame the keys finished rising, which is what read
   * as the panel being "covered": here the same distance is crossed on the keyboard's
   * own clock, so the compose bar meets the keys as they arrive.
   */
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      const h = e.endCoordinates?.height || 0;
      setKeyboard(h);
      Animated.timing(kb, { toValue: h, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboard(0);
      Animated.timing(kb, { toValue: 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    });
    return () => { shown.remove(); hidden.remove(); };
  }, [kb]);

  useEffect(() => {
    live.current = true;
    Animated.parallel([
      // The overlay carries the keyboard's padding as well as its fade, and one node
      // cannot be driven natively for one property and by JS for the other. The sheet
      // below keeps the native driver; this fade crosses the same 200ms in JS.
      Animated.timing(shade.current, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: false }),
      Animated.timing(rise.current, { toValue: 1, duration: 160, easing: Easing.out(Easing.ease), useNativeDriver: true }),
    ]).start();
    return () => {
      live.current = false;
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  /** The site's own close: the sheet slides back down, fades, and only then unmounts. */
  const requestClose = useCallback(() => {
    if (closeTimer.current) return;
    setClosing(true);
    Animated.timing(rise.current, { toValue: 0, duration: 210, easing: Easing.in(Easing.ease), useNativeDriver: true }).start();
    Animated.timing(shade.current, { toValue: 0, duration: 200, easing: Easing.in(Easing.ease), useNativeDriver: false }).start();
    closeTimer.current = setTimeout(() => onClose(), 215);
  }, [onClose]);

  const isMedia = mediaIndex !== undefined;
  const query = useCallback(() => ({
    post: targetId,
    top: isMedia ? undefined : 1,
    media_index: isMedia ? mediaIndex : undefined,
    order: sort === 'oldest' ? 'oldest' : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [targetId, isMedia, mediaIndex, sort]);

  const pull = useCallback(async (next?: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.get<{
        results: Record<string, unknown>[]; next_cursor: string | null; has_more: boolean;
      }>('/api/comments/', { ...query(), cursor: next });
      if (!live.current) return;
      const mapped = (page.results || []).map(row => mapComment(row, me?.id));
      setRows(prev => (next ? [...prev, ...mapped] : mapped));
      setCursor(page.next_cursor || null);
      setHasMore(page.has_more !== false && !!page.next_cursor);
    } catch {
      if (live.current) setError(t('listFailed'));
    } finally {
      if (live.current) setLoading(false);
    }
  }, [query, me?.id, t]);

  useEffect(() => {
    setRows([]);
    setThreads({});
    setOpenThread({});
    void pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort]);

  // The card's number and this sheet's heading must never disagree, so the
  // server's own page size is what the heading prints once the first page lands.
  useEffect(() => { setCount(total); }, [total]);

  const loadMore = () => {
    if (loading || !hasMore) return;
    void pull(cursor || undefined);
  };

  const openReplies = async (id: number, willOpen: boolean) => {
    setOpenThread(prev => ({ ...prev, [id]: willOpen }));
    if (!willOpen || threads[id]) return;
    try {
      const page = await api.get<{ results: Record<string, unknown>[] }>('/api/comments/', { parent: String(id) });
      if (!live.current) return;
      setThreads(prev => ({ ...prev, [id]: (page.results || []).map(row => mapComment(row, me?.id)) }));
    } catch {
      if (live.current) setThreads(prev => ({ ...prev, [id]: [] }));
    }
  };

  const likeOf = (c: Comment) => likes[c.id] || { kind: c.myReaction, n: c.likeCount };

  const toggleLike = async (c: Comment) => {
    if (!me) { onToast(t('needLogin')); return; }
    const now = likeOf(c);
    const nextKind = now.kind ? undefined : ('like' as ReactionKind);
    const optimistic = { kind: nextKind, n: Math.max(0, now.n + (nextKind ? 1 : -1)) };
    setLikes(prev => ({ ...prev, [c.id]: optimistic }));
    try {
      if (nextKind) await api.post('/api/reactions/', { target_type: 'comment', target_id: String(c.id), kind: 'like' });
      else await api.del('/api/reactions/toggle/', { target_type: 'comment', target_id: String(c.id) });
    } catch (err) {
      setLikes(prev => ({ ...prev, [c.id]: now }));
      onToast(err instanceof ApiError ? err.detail : t('listFailed'));
    }
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    if (!me) { onToast(t('needLogin')); return; }
    setSending(true);
    try {
      const row = await api.post<Record<string, unknown>>('/api/comments/', {
        post: targetId,
        parent: replyingTo?.id || null,
        media_index: isMedia ? mediaIndex : null,
        text: body,
      });
      const saved = mapComment(row, me?.id);
      if (replyingTo) {
        setThreads(prev => ({ ...prev, [replyingTo.id]: [...(prev[replyingTo.id] || []), saved] }));
        setOpenThread(prev => ({ ...prev, [replyingTo.id]: true }));
      } else {
        setRows(prev => (sort === 'oldest' ? [...prev, saved] : [saved, ...prev]));
      }
      setCount(prev => prev + 1);
      onCount(1);
      setText('');
      setReplyingTo(null);
      setEmojiOpen(false);
      // The row the reader just wrote has to be the row they see.
      setTimeout(() => scroll.current?.scrollTo({ y: sort === 'oldest' ? 999999 : 0, animated: true }), 60);
    } catch (err) {
      // A refused draft stays in the box rather than vanishing on the reader.
      onToast(err instanceof ApiError ? err.detail : 'Could not send your comment.');
    } finally {
      setSending(false);
    }
  };

  const startReply = (c: Comment) => {
    setReplyingTo({ id: c.parentId || c.id, name: c.name });
    setText(`@${c.name} `);
    if (!c.parentId) void openReplies(c.id, true);
    box.current?.focus();
  };

  const remove = async (c: Comment) => {
    const thread = threads[c.id] || [];
    setRows(prev => prev.filter(row => row.id !== c.id));
    setThreads(prev => {
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    setCount(prev => Math.max(0, prev - (1 + thread.length)));
    onCount(-(1 + thread.length));
    try {
      await api.del(`/api/comments/${c.id}/`);
      onToast(t('deleted'));
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'The comment is still up.');
      void pull();
    }
  };

  const append = (token: string) => {
    setText(prev => (prev && !prev.endsWith(' ') ? `${prev} ${token}` : prev + token));
    box.current?.focus();
  };

  const H = Dimensions.get('window').height;
  const quickKinds = [...mix, ...REACTIONS.map(r => r.kind).filter(k => mix.indexOf(k) < 0)];
  const shown = quickKinds.slice(0, 5);

  const renderRow = (c: Comment, isReply = false) => {
    const liked = likeOf(c);
    const replyTotal = isReply ? 0 : Math.max(c.replyCount, (threads[c.id] || []).length);
    const thread = threads[c.id] || [];
    const open = !!openThread[c.id];
    return (
      <View key={c.id} style={[s.row, isReply ? s.replyRow : null]}>
        <Avatar person={{ id: c.authorId, name: c.name, username: c.username, avatar: c.avatar }} size={isReply ? 26 : 30} />
        <View style={s.content}>
          {!!c.notices.length && <NoticeBanner notices={c.notices} />}
          <View style={[s.bubble, { backgroundColor: theme.surface }]}>
            <View style={s.bubbleHead}>
              <Text style={[s.author, { color: theme.ink }]} numberOfLines={1}>{c.name || c.username}</Text>
              {c.verified && <VerifiedBadge size={13} />}
              {c.isAuthor && (
                <View
                  style={[
                    s.authorChip,
                    { borderColor: theme.brandRing, backgroundColor: mode === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.55)' },
                  ]}
                >
                  <Icon name="edit" size={9} color={theme.red} />
                  <Text style={[s.authorChipText, { color: theme.red }]}>{t('author')}</Text>
                </View>
              )}
            </View>
            <Text style={[s.bubbleText, { color: theme.ink }]}><Mentioned text={c.text} /></Text>
          </View>
          <View style={s.meta}>
            <Text style={[s.time, { color: theme.muted }]}>{ago(c.ts, lang)}</Text>
            <Pressable
              onPress={() => void toggleLike(c)}
              style={({ pressed }) => [s.metaBtn, pressed ? s.pressed : null]}
              accessibilityRole="button"
              accessibilityLabel={t('like')}
            >
              <Icon name="thumb" size={15} color={liked.kind ? theme.like : theme.muted} />
              <Text style={[s.metaText, { color: liked.kind ? theme.like : theme.muted }]}>
                {liked.n > 0 ? compact(liked.n) : t('like')}
              </Text>
            </Pressable>
            <Pressable onPress={() => startReply(c)} style={({ pressed }) => [s.metaBtn, pressed ? s.pressed : null]}>
              <Text style={[s.metaText, { color: theme.muted }]}>{t('reply')}</Text>
            </Pressable>
            {c.mine ? (
              <Pressable onPress={() => void remove(c)} style={({ pressed }) => [s.metaBtn, pressed ? s.pressed : null]}>
                <Text style={[s.metaText, { color: theme.brand }]}>{t('delete')}</Text>
              </Pressable>
            ) : me ? (
              <Pressable
                onPress={() => setMenu(menu === c.id ? null : c.id)}
                style={s.dot}
                accessibilityRole="button"
                accessibilityLabel={t('report')}
              >
                <Icon name="dots" size={15} color={theme.muted} />
              </Pressable>
            ) : null}
            {menu === c.id && (
              <View style={[s.pop, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                <Pressable
                  style={s.popItem}
                  onPress={() => { setMenu(null); setReporting(c.id); }}
                >
                  <Text style={[s.popText, { color: theme.brand }]}>{t('report')}</Text>
                </Pressable>
              </View>
            )}
          </View>
          {replyTotal > 0 && (
            <>
              <Pressable
                onPress={() => void openReplies(c.id, !open)}
                style={s.viewReplies}
                accessibilityRole="button"
              >
                <View style={[s.threadLine, { backgroundColor: theme.line }]} />
                <Text style={[s.viewRepliesText, { color: theme.muted }]}>
                  {open ? 'Hide replies' : `View ${num(replyTotal, lang)} ${replyTotal === 1 ? 'reply' : 'replies'}`}
                </Text>
                <ChevDown open={open} color={theme.muted} />
              </Pressable>
              {open && (
                <Appear from={-4} duration={240} style={[s.thread, { borderLeftColor: theme.line }]}>
                  {thread.map(reply => renderRow(reply, true))}
                  {!thread.length && loading ? <Text style={[s.time, { color: theme.muted }]}>…</Text> : null}
                  {replyTotal > thread.length ? (
                    <Pressable onPress={() => void openReplies(c.id, true)} style={s.moreReplies}>
                      <Text style={[s.viewRepliesText, { color: theme.muted }]}>
                        {`View more replies (${Math.max(0, replyTotal - thread.length)})`}
                      </Text>
                    </Pressable>
                  ) : null}
                </Appear>
              )}
            </>
          )}
        </View>
      </View>
    );
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={requestClose} statusBarTranslucent>
      <Animated.View
        pointerEvents={closing ? 'none' : 'auto'}
        style={[s.overlay, { opacity: shade.current, paddingBottom: kb }]}
      >
        <Pressable style={s.shade} onPress={requestClose} accessibilityLabel={t('close')} />
        <Animated.View
          style={[
            s.sheet,
            {
              backgroundColor: theme.paper,
              opacity: rise.current.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1] }),
              transform: [{ translateY: rise.current.interpolate({ inputRange: [0, 1], outputRange: [H, 0] }) }],
            },
          ]}
        >
          <View style={[s.grip, { backgroundColor: theme.muted }]} />
          <View style={[s.heading, { borderBottomColor: theme.line }]}>
            <View style={s.headRow}>
              <View style={s.icons}>
                {shown.map(kind => {
                  const on = myReaction === kind;
                  return (
                    <Pressable
                      key={kind}
                      onPress={() => onReact(kind)}
                      style={[
                        s.iconBtn,
                        on ? { backgroundColor: kind === 'like' ? theme.likeTint : theme.brandTint } : null,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={t(kind)}
                    >
                      <ReactionArt kind={kind} size={18} />
                    </Pressable>
                  );
                })}
              </View>
              {reactionCount > 0 ? (
                <Text style={[s.headCount, { color: theme.muted }]}>{num(reactionCount, lang)}</Text>
              ) : null}
            </View>
            <Pressable onPress={requestClose} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={20} color={theme.ink} />
            </Pressable>
          </View>

          {/* .comments-sort: the word "Comments" bold, the order plain beside it with no
              chrome of its own, and the tally pushed to the right. */}
          <View style={s.sortRow}>
            <View style={s.sortLabelWrap}>
              <Text style={[s.sortLabel, { color: theme.ink }]}>{'Comments'}</Text>
              <Pressable
                onPress={() => setSort(sort === 'newest' ? 'oldest' : 'newest')}
                style={s.sortBtn}
                accessibilityRole="button"
                accessibilityLabel="Sort comments"
              >
                <Text style={[s.sortText, { color: theme.muted }]}>{sort === 'newest' ? 'Newest' : 'Oldest'}</Text>
              </Pressable>
            </View>
            <Text style={[s.sortCount, { color: theme.muted }]}>{num(count, lang)}</Text>
          </View>

          <ScrollView
            ref={scroll}
            style={s.list}
            contentContainerStyle={s.listBody}
            keyboardShouldPersistTaps="handled"
            onScroll={() => menu && setMenu(null)}
          >
            {error && !rows.length ? (
              <View style={s.empty}>
                <Text style={[s.emptyTitle, { color: theme.ink }]}>{error}</Text>
                <Pressable onPress={() => void pull()} style={[s.ghost, { borderColor: theme.line }]}>
                  <Text style={[s.ghostText, { color: theme.ink }]}>{t('retry')}</Text>
                </Pressable>
              </View>
            ) : loading && !rows.length ? (
              [0, 1, 2].map(i => (
                <View style={s.row} key={`sk-${i}`}>
                  <View style={[s.skAvatar, { backgroundColor: theme.surface }]} />
                  <View style={s.skLines}>
                    <View style={[s.skBar, { backgroundColor: theme.surface }]} />
                    <View style={[s.skBar, s.skBarShort, { backgroundColor: theme.surface }]} />
                  </View>
                </View>
              ))
            ) : !rows.length ? (
              <View style={s.empty}>
                <Icon name="comment" size={48} color={theme.brand} />
                <Text style={[s.emptyTitle, { color: theme.ink }]}>{'No comments yet'}</Text>
                <Text style={[s.emptyText, { color: theme.muted }]}>{'Be the first to comment.'}</Text>
              </View>
            ) : (
              rows.map(row => renderRow(row))
            )}
            {hasMore ? (
              <Pressable onPress={loadMore} style={s.more} accessibilityRole="button">
                <Text style={[s.moreText, { color: theme.brand }]}>{loading ? '…' : t('loadMore')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          {me ? (
            <View style={[s.compose, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: keyboard ? 10 : 10 + insets.bottom }]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.suggests} contentContainerStyle={s.suggestRow}>
                {shown.map(kind => (
                  <Pressable key={kind} onPress={() => append(reactionEmoji(kind))} style={[s.suggestEmoji, { backgroundColor: theme.surface, borderColor: theme.line }]}>
                    <Text style={s.suggestEmojiText} allowFontScaling={false}>{reactionEmoji(kind)}</Text>
                  </Pressable>
                ))}
                {SUGGESTIONS.map(word => (
                  <Pressable key={word} onPress={() => append(word)} style={[s.suggestChip, { backgroundColor: theme.surface, borderColor: theme.line }]}>
                    <Text style={[s.suggestChipText, { color: theme.ink }]}>{word}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              {replyingTo ? (
                <Appear from={4} duration={200} style={[s.replyBanner, { backgroundColor: theme.brandTint, borderLeftColor: theme.brand }]}>
                  <Text style={[s.replyText, { color: theme.muted }]}>
                    {`${t('replyingTo')} `}
                    <Text style={{ color: theme.ink, fontWeight: '700' }}>{replyingTo.name}</Text>
                  </Text>
                  <Pressable
                    onPress={() => { setReplyingTo(null); setText(''); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('cancel')}
                  >
                    <Icon name="x" size={15} color={theme.muted} />
                  </Pressable>
                </Appear>
              ) : null}
              {emojiOpen ? (
                <View style={[s.emojiPicker, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                  <ScrollView style={s.emojiScroll}>
                    <View style={s.emojiGrid}>
                      {EMOJIS.map(em => (
                        <Pressable key={em} onPress={() => append(em)} style={s.emojiCell}>
                          <Text style={s.emojiText} allowFontScaling={false}>{em}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </ScrollView>
                </View>
              ) : null}
              <View style={s.composeRow}>
                <Avatar person={{ id: me.id, name: me.name, username: me.username, avatar: me.avatar }} size={30} />
                <TextInput
                  ref={box}
                  value={text}
                  onChangeText={(v) => setText(capWords(v))}
                  onFocus={() => { /* the band shrinks with the keyboard listener */ }}
                  placeholder={replyingTo ? 'Write a reply…' : `Comment as ${me.name || me.username}`}
                  placeholderTextColor={theme.muted}
                  multiline
                  maxLength={WORD_CHARS}
                  autoCapitalize="sentences"
                  autoCorrect
                  blurOnSubmit={false}
                  style={[
                    s.field,
                    { backgroundColor: theme.surface, color: theme.ink },
                    text.length > 60 ? s.fieldTall : null,
                  ]}
                />
                <Pressable
                  onPress={() => setEmojiOpen(v => !v)}
                  style={[s.iconAction, emojiOpen ? { backgroundColor: theme.brandTint } : null]}
                  accessibilityRole="button"
                  accessibilityLabel="Emoji"
                >
                  <Icon name="smile" size={22} color={emojiOpen ? theme.brand : theme.muted} />
                </Pressable>
                <Pressable
                  onPress={() => void send()}
                  disabled={!text.trim() || sending}
                  style={[s.iconAction, (!text.trim() || sending) ? s.dim : null]}
                  accessibilityRole="button"
                  accessibilityLabel="Send comment"
                >
                  <Icon name="send" size={20} color={theme.brand} />
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={[s.compose, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: keyboard ? 10 : 10 + insets.bottom }]}>
              <Text style={[s.signIn, { color: theme.brand }]}>{t('needLogin')}</Text>
            </View>
          )}
        </Animated.View>
      </Animated.View>
      {reporting !== null && (
        <ReportSheet
          targetType="comment"
          targetId={String(reporting)}
          onClose={() => setReporting(null)}
          onToast={onToast}
        />
      )}
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  shade: { ...StyleSheet.absoluteFill },
  sheet: {
    width: '100%', maxWidth: 560,
    // Eighty-eight of the band that is left once the keyboard has taken its share, so
    // the sheet gives room to the keys and keeps its compose bar above them.
    height: '88%',
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: -12 },
    elevation: 24, overflow: 'hidden',
  },
  grip: { width: 36, height: 4, borderRadius: 4, opacity: 0.5, alignSelf: 'center', marginTop: 10, marginBottom: 4 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  icons: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconBtn: { padding: 3, borderRadius: 999 },
  headCount: { fontSize: 13, fontWeight: '600' },
  close: { padding: 6 },

  sortRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  sortLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sortLabel: { fontSize: 12, fontWeight: '700' },
  sortBtn: { paddingHorizontal: 4, paddingVertical: 2 },
  sortText: { fontSize: 12 },
  sortCount: { fontSize: 12 },

  list: { flex: 1 },
  listBody: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 16, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  replyRow: { marginBottom: 10 },
  content: { flex: 1, minWidth: 0 },
  bubble: { borderRadius: 16, borderTopLeftRadius: 0, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 6, alignSelf: 'flex-start', maxWidth: '100%' },
  bubbleHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  author: { fontSize: 12, fontWeight: '700', maxWidth: 190 },
  authorChip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderRadius: 999, paddingLeft: 7, paddingRight: 7, paddingTop: 1, paddingBottom: 2 },
  authorChipText: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.2 },
  bubbleText: { fontSize: 13, lineHeight: 19, marginTop: 3 },

  meta: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 8, position: 'relative' },
  time: { fontSize: 10 },
  metaBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  metaText: { fontSize: 10, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  dot: { padding: 4 },
  pop: {
    position: 'absolute', right: 0, top: -34, minWidth: 150,
    borderWidth: 1, borderRadius: 12, padding: 5,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 8,
  },
  popItem: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 7 },
  popText: { fontSize: 13, fontWeight: '600' },

  viewReplies: { flexDirection: 'row', alignItems: 'center', gap: 7, marginVertical: 2, paddingVertical: 4, alignSelf: 'flex-start' },
  viewRepliesText: { fontSize: 12, fontWeight: '700' },
  threadLine: { width: 18, height: 2, borderRadius: 2 },
  thread: { marginLeft: 6, paddingLeft: 14, borderLeftWidth: 2, marginTop: 4, marginBottom: 10 },
  moreReplies: { alignSelf: 'flex-start', paddingVertical: 4 },
  moreText: { fontSize: 12, fontWeight: '700' },
  more: { alignSelf: 'center', paddingVertical: 14 },

  empty: { minHeight: 200, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 24 },
  emptyTitle: { fontSize: 18, fontWeight: '700', marginTop: 12 },
  emptyText: { fontSize: 13 },
  ghost: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, marginTop: 6 },
  ghostText: { fontSize: 13, fontWeight: '600' },
  signIn: { fontSize: 14, padding: 10 },

  compose: { borderTopWidth: 1, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 },
  suggests: { marginBottom: 8 },
  suggestRow: { gap: 6, paddingVertical: 2, paddingRight: 8 },
  suggestEmoji: { width: 40, height: 40, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  suggestEmojiText: { fontSize: 20, lineHeight: 24, includeFontPadding: false },
  suggestChip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1 },
  suggestChipText: { fontSize: 13, fontWeight: '600' },

  replyBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
    marginHorizontal: 2, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 7,
    borderRadius: 10, borderLeftWidth: 3,
  },
  replyText: { fontSize: 12, flex: 1 },

  emojiPicker: { position: 'absolute', right: 10, bottom: 78, width: 300, borderRadius: 16, borderWidth: 1, padding: 8, zIndex: 5 },
  emojiScroll: { maxHeight: 200 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { width: '12.5%', height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  emojiText: { fontSize: 22, lineHeight: 26, includeFontPadding: false },

  composeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: { flex: 1, minWidth: 0, borderRadius: 22, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, maxHeight: 120, minHeight: 40 },
  fieldTall: { paddingVertical: 11 },
  iconAction: { width: 36, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  dim: { opacity: 0.35 },

  skAvatar: { width: 30, height: 30, borderRadius: 15 },
  skLines: { flex: 1, gap: 7 },
  skBar: { height: 11, width: '62%', borderRadius: 6 },
  skBarShort: { width: '40%', height: 9 },
});
