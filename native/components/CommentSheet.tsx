import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated, Dimensions, Easing, Keyboard, LayoutChangeEvent, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import {
  Comment, REACTIONS, ReactionKind, ago, capWords, mapComment, num, reactionEmoji, WORD_CHARS,
} from '../lib/feed';
import Avatar from './Avatar';
import Icon from './Icon';
import { ReactionArt } from './Icon';
import VerifiedBadge from './VerifiedBadge';
import NoticeBanner from './NoticeBanner';
import Popover, { type Anchor } from './Popover';
import ReactionBar, { ReactionTrayLayer } from './ReactionBar';
import ReportSheet from './ReportSheet';
import useKeyboardBand from '../lib/useKeyboardBand';

const SUGGESTIONS = ['Nice!', 'Beautiful!', 'Congrats!', 'Love this!', 'Amazing!', 'So good!', 'Well done!'];
const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨',
  '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺',
  '😤', '🤯', '😋', '😘', '😜', '🤗'];

// `.comment-mention` — the name a reply is aimed at, worn blue rather than bold.
const MENTION = /(@[\w]+)/g;
const MENTION_LIGHT = '#1D6FD6';
const MENTION_DARK = '#7DB8FF';

/**
 * The reply's target, then any handle inside the sentence.
 *
 * `names` is every display name this thread knows, longest match first. A reply opens
 * with the whole name of whoever was tapped, and that is not always the person whose
 * thread it sits in, so the blue run is measured against all of them: "@Prajwal Dhital"
 * goes blue end to end because a name is not one word.
 */
function Mentioned({ text, names = [] }: { text: string; names?: string[] }) {
  const { mode } = useApp();
  const blue = mode === 'dark' ? MENTION_DARK : MENTION_LIGHT;
  const nodes: React.ReactNode[] = [];
  let rest = text;
  const lead = names
    .filter(Boolean)
    .map(name => `@${name}`)
    .filter(head => rest.slice(0, head.length).toLowerCase() === head.toLowerCase())
    .sort((a, b) => b.length - a.length)[0];
  if (lead) {
    nodes.push(<Text key="lead" style={{ color: blue, fontWeight: '600' }}>{lead}</Text>);
    rest = rest.slice(lead.length);
  }
  rest.split(MENTION).forEach((part, i) => {
    if (!part) return;
    nodes.push(part.startsWith('@')
      ? <Text key={`m${i}`} style={{ color: blue, fontWeight: '600' }}>{part}</Text>
      : <Text key={`t${i}`}>{part}</Text>);
  });
  return <>{nodes}</>;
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
function ChevDown({ open, color, size = 15 }: { open: boolean; color: string; size?: number }) {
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
  mix?: ReactionKind[];
  reactionCount?: number;
  myReaction?: ReactionKind;
  onReact?: (kind: ReactionKind) => void;
  /** Moves the card's own bubble when a comment lands or goes away. */
  onCount?: (delta: number) => void;
  onClose?: () => void;
  onToast: (message: string) => void;
  /** `sheet` floats over the feed; `page` is the thread the post page carries inline. */
  presentation?: 'sheet' | 'page';
  /** The post itself, carried at the head of the page's one scroller. */
  threadHeader?: React.ReactNode;
  /** Bumped by the card's Comment button: the page focuses the box instead of opening a panel. */
  focusSignal?: number;
  /**
   * The sentence for a post that was taken down. Its thread has nowhere to write: the
   * post stays for its author as a reminder and the server refuses a word on it, so the
   * box is replaced by the line rather than offering a send that only fails.
   */
  hold?: string | null;
}

/**
 * The thread, as the site writes it: the heading, the order, the rows with their
 * replies one pull at a time, and the compose bar that keeps the draft above the keys.
 *
 * Replies are pulled per thread rather than with the page, because a long argument
 * under one comment would otherwise push the rest of the stream off the screen.
 */
export default function CommentSheet({
  postId, mediaIndex, total, mix = [], reactionCount = 0, myReaction, onReact, onCount, onClose,
  onToast, presentation = 'sheet', threadHeader, focusSignal = 0, hold = null,
}: Props) {
  const { theme, me, lang, mode, t, suspensionLock } = useApp();
  const router = useRouter();
  const sheet = presentation === 'sheet';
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
  const [menu, setMenu] = useState<{ id: number; at: Anchor } | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [likes, setLikes] = useState<Record<number, { kind?: ReactionKind; n: number }>>({});
  const [threads, setThreads] = useState<Record<number, Comment[]>>({});
  const [openThread, setOpenThread] = useState<Record<number, boolean>>({});
  /** Replies this reader took down, so "View 3 replies" does not keep a deleted one. */
  const [cuts, setCuts] = useState<Record<number, number>>({});

  const [closing, setClosing] = useState(false);
  const rise = useRef(new Animated.Value(0));
  const down = useRef(new Animated.Value(0));
  const shade = useRef(new Animated.Value(0));
  const { pad, foot, onLayout, surface } = useKeyboardBand();
  /** The pinned compose bar's own height, so the thread can hold that much room. */
  const [bar, setBar] = useState(84);
  const onBar = useCallback((e: LayoutChangeEvent) => setBar(Math.round(e.nativeEvent.layout.height)), []);
  const box = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const dots = useRef<Record<number, React.ComponentRef<typeof View> | null>>({});
  const live = useRef(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const doorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const targetId = String(postId);

  /**
   * The motion the site gives this sheet. `commentSheetIn` is a plain fade (`opacity: 0 →
   * 1` in .16s) over an overlay that fades in .2s, so the panel is already standing at the
   * foot of the screen while it appears. Sliding it up from below instead is what showed
   * the page behind it for a second on every open.
   */
  useEffect(() => {
    live.current = true;
    if (!sheet) return () => { live.current = false; };
    Animated.parallel([
      // Neither node rides the native driver: the overlay carries the keyboard's padding as
      // well as its fade, and one node cannot be driven natively for one property and by JS
      // for the other, so both fades cross their 200ms the same way.
      Animated.timing(shade.current, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: false }),
      Animated.timing(rise.current, { toValue: 1, duration: 160, easing: Easing.out(Easing.ease), useNativeDriver: false }),
    ]).start();
    return () => {
      live.current = false;
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (doorTimer.current) clearTimeout(doorTimer.current);
    };
  }, [sheet]);

  /** The site's own close: the sheet slides back down, fades, and only then unmounts. */
  const requestClose = useCallback(() => {
    if (!sheet) { onClose?.(); return; }
    if (closeTimer.current) return;
    setClosing(true);
    Keyboard.dismiss();
    // `commentSheetOut { to { transform: translateY(100%); opacity: .6 } }` over .21s.
    Animated.timing(rise.current, { toValue: 0.6, duration: 210, easing: Easing.in(Easing.ease), useNativeDriver: false }).start();
    Animated.timing(down.current, { toValue: 1, duration: 210, easing: Easing.in(Easing.ease), useNativeDriver: false }).start();
    Animated.timing(shade.current, { toValue: 0, duration: 200, easing: Easing.in(Easing.ease), useNativeDriver: false }).start();
    closeTimer.current = setTimeout(() => onClose?.(), 215);
  }, [onClose, sheet]);

  /**
   * The card's Comment button on the post page. There is no panel to open there, so
   * the tap does what it does on the site: the box takes the caret and the keys come up
   * to meet a bar that is already held at the foot of the screen.
   */
  useEffect(() => {
    if (sheet || !focusSignal) return;
    box.current?.focus();
  }, [focusSignal, sheet]);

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

  /**
   * The site's `react` for a comment row: the same face twice lifts it off, another
   * face moves the seat's chip over, and the tally only moves when the row goes from
   * nothing to something or back, since one person never holds two reactions.
   */
  const reactTo = async (c: Comment, kind: ReactionKind) => {
    if (!me) { onToast(t('needLogin')); return; }
    const now = likeOf(c);
    const off = now.kind === kind;
    const nextKind = off ? undefined : kind;
    setLikes(prev => ({
      ...prev,
      [c.id]: { kind: nextKind, n: Math.max(0, now.n + ((nextKind ? 1 : 0) - (now.kind ? 1 : 0))) },
    }));
    try {
      if (off) await api.del('/api/reactions/toggle/', { target_type: 'comment', target_id: String(c.id) });
      else await api.post('/api/reactions/', { target_type: 'comment', target_id: String(c.id), kind });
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
      onCount?.(1);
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

  /**
   * A row goes out of the list it was read from. A reply lives inside its parent's
   * thread rather than among the top rows, so taking one down has to edit that array
   * too — otherwise the tap deletes the row on the server and leaves it on screen.
   */
  const remove = async (c: Comment) => {
    setMenu(null);
    const nested = threads[c.id] || [];
    const gone = 1 + nested.length;
    setRows(prev => prev.filter(row => row.id !== c.id));
    setThreads(prev => {
      const next = { ...prev };
      delete next[c.id];
      const under = c.parentId ? next[c.parentId] : undefined;
      if (under) next[c.parentId as number] = under.filter(r => r.id !== c.id);
      return next;
    });
    if (c.parentId) setCuts(prev => ({ ...prev, [c.parentId as number]: (prev[c.parentId as number] || 0) + 1 }));
    setCount(prev => Math.max(0, prev - gone));
    onCount?.(-gone);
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

  const win = Dimensions.get('window');
  const quickKinds = [...mix, ...REACTIONS.map(r => r.kind).filter(k => mix.indexOf(k) < 0)];
  const shown = quickKinds.slice(0, 5);

  /** Every face this thread has on screen: the name a reply opens with is one of these. */
  const mentionNames = (() => {
    const out = new Set<string>();
    for (const row of rows) out.add(row.name || row.username);
    for (const list of Object.values(threads)) {
      for (const reply of list) out.add(reply.name || reply.username);
    }
    if (me?.name) out.add(me.name);
    return [...out].filter(Boolean);
  })();

  /**
   * A name and a face are doors, exactly as they are on the site: they open that profile.
   * On the video screen this thread is a native Modal, and a screen pushed underneath one
   * stays invisible until the Modal is gone — so the way out is taken first and the push
   * rides just behind the fade.
   */
  const openProfile = (username?: string) => {
    if (!username) return;
    if (!sheet) { router.push(`/u/${username}`); return; }
    requestClose();
    if (doorTimer.current) clearTimeout(doorTimer.current);
    doorTimer.current = setTimeout(() => router.push(`/u/${username}`), 260);
  };

  const renderRow = (c: Comment, isReply = false, lead?: string) => {
    const liked = likeOf(c);
    const cut = cuts[c.id] || 0;
    const replyTotal = isReply ? 0 : Math.max(0, c.replyCount - cut, (threads[c.id] || []).length);
    const thread = threads[c.id] || [];
    const open = !!openThread[c.id];
    // A suspended word is a reminder, not a thread to keep working, and a live word
    // under a suspended post has the same answer: the server refuses both.
    const suspOff = suspensionLock('comment', c.status);
    const off = suspOff || (hold ? { msg: hold } : null);
    return (
      <View key={c.id} style={[s.row, isReply ? s.replyRow : null]}>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${c.name || c.username}'s profile`}
          onPress={() => openProfile(c.username)}
          hitSlop={6}
          style={({ pressed }) => [s.idLink, pressed && s.idPressed]}
        >
          <Avatar person={{ id: c.authorId, name: c.name, username: c.username, avatar: c.avatar }} size={isReply ? 26 : 30} />
        </Pressable>
        <View style={s.content}>
          {!!c.notices.length && <NoticeBanner notices={c.notices} />}
          <View style={[s.bubble, { backgroundColor: theme.surface }]}>
            <View style={s.bubbleHead}>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Open ${c.name || c.username}'s profile`}
                onPress={() => openProfile(c.username)}
                hitSlop={6}
                style={({ pressed }) => [s.idLink, pressed && s.idPressed]}
              >
                <Text style={[s.author, { color: theme.ink }]} numberOfLines={1}>{c.name || c.username}</Text>
              </Pressable>
              {c.verified && <VerifiedBadge size={13} />}
              {c.isAuthor && (
                <View
                  style={[
                    s.authorChip,
                    { borderColor: theme.brandRing, backgroundColor: mode === 'dark' ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.55)' },
                  ]}
                >
                  <Icon name="edit" size={10} color={theme.red} />
                  <Text style={[s.authorChipText, { color: theme.red }]}>{t('author')}</Text>
                </View>
              )}
            </View>
            <Text style={[s.bubbleText, { color: theme.ink }]}>
              <Mentioned text={c.text} names={lead ? [lead, ...mentionNames] : mentionNames} />
            </Text>
          </View>
          <View style={s.meta}>
            <Text style={[s.time, { color: theme.muted }]}>{ago(c.ts, lang)}</Text>
            <ReactionBar
              small
              kind={liked.kind}
              count={liked.n}
              emptyLabel={t('like')}
              signedIn={!!me}
              lock={off}
              onToast={onToast}
              onNeedSignIn={() => onToast(t('needLogin'))}
              onReact={kind => void reactTo(c, kind)}
            />
            <Pressable
              onPress={() => {
                if (off) { onToast(off.msg); return; }
                startReply(c);
              }}
              style={({ pressed }) => [s.metaBtn, pressed ? s.pressed : null, off ? s.dim : null]}
              accessibilityRole="button"
              accessibilityLabel={t('reply')}
            >
              <Text style={[s.metaText, { color: theme.muted }]}>{t('reply')}</Text>
            </Pressable>
            {c.mine ? (
              <Pressable
                onPress={() => {
                  if (suspOff) { onToast(suspOff.msg); return; }
                  void remove(c);
                }}
                style={({ pressed }) => [s.metaBtn, pressed ? s.pressed : null, suspOff ? s.dim : null]}
                accessibilityRole="button"
                accessibilityLabel={t('delete')}
              >
                <Text style={[s.metaText, { color: theme.brand }]}>{t('delete')}</Text>
              </Pressable>
            ) : me ? (
              <View ref={node => { dots.current[c.id] = node; }} style={s.dotWrap}>
                <Pressable
                  onPress={() => {
                    if (suspOff) { setMenu(null); onToast(suspOff.msg); return; }
                    if (menu?.id === c.id) { setMenu(null); return; }
                    const node = dots.current[c.id];
                    if (!node) { setMenu({ id: c.id, at: { x: win.width - 190, y: 120, w: 180, h: 20 } }); return; }
                    node.measureInWindow((x, y, w, h) => setMenu({ id: c.id, at: { x, y, w, h } }));
                  }}
                  style={s.dot}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('report')}
                >
                  <Icon name="dots" size={18} color={theme.muted} />
                </Pressable>
              </View>
            ) : null}
          </View>
          {menu?.id === c.id && (
            <Popover anchor={menu.at} width={158} placement="above" gap={4} screen={win} onClose={() => setMenu(null)}>
              <View style={[s.pop, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                <Pressable
                  style={s.popItem}
                  onPress={() => { setMenu(null); setReporting(c.id); }}
                  accessibilityRole="button"
                >
                  <Text style={[s.popText, { color: theme.brand }]}>{t('report')}</Text>
                </Pressable>
              </View>
            </Popover>
          )}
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
                  {thread.map(reply => renderRow(reply, true, c.name || c.username))}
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

  const heading = sheet ? (
    <View style={[s.heading, { borderBottomColor: theme.line }]}>
      <View style={s.headRow}>
        <View style={s.icons}>
          {shown.map(kind => {
            const on = myReaction === kind;
            return (
              <Pressable
                key={kind}
                onPress={() => onReact?.(kind)}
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
      <Pressable onPress={requestClose} style={s.close} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('close')}>
        <Icon name="x" size={21} color={theme.ink} />
      </Pressable>
    </View>
  ) : null;

  // `.comments-sort`: the word "Comments" bold, the order plain beside it with no
  // chrome of its own, and the tally pushed to the right.
  const sortRow = (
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
  );

  const body = (
    <>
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
    </>
  );

  const composer = hold ? (
    <View style={[s.compose, !sheet && s.pinShadow, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: 10 + foot }]}>
      <View style={s.composeRow}>
        <Icon name="lock" size={15} color={theme.brand} />
        <Text style={[s.signIn, { color: theme.muted, padding: 0 }]} numberOfLines={2}>{hold}</Text>
      </View>
    </View>
  ) : me ? (
    <View style={[s.compose, !sheet && s.pinShadow, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: 10 + foot }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.suggests} contentContainerStyle={s.suggestRow} keyboardShouldPersistTaps="always">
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
            <Icon name="x" size={16} color={theme.muted} />
          </Pressable>
        </Appear>
      ) : null}
      {emojiOpen ? (
        <View style={[s.emojiPicker, { backgroundColor: theme.paper, borderColor: theme.line }]}>
          <ScrollView style={s.emojiScroll} keyboardShouldPersistTaps="always">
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
    <View style={[s.compose, !sheet && s.pinShadow, { borderTopColor: theme.line, backgroundColor: theme.paper, paddingBottom: 10 + foot }]}>
      <Text style={[s.signIn, { color: theme.brand }]}>{t('needLogin')}</Text>
    </View>
  );

  if (!sheet) {
    // The site's post page holds its bar and its compose box still and lets only the
    // middle move, so the box is never the last row of a page long enough to be under
    // the reader's thumb already.
    return (
      // The tray a Like raises is painted on this layer rather than in a window of its
      // own, which is the only way the keys stay standing under a half-written comment.
      <ReactionTrayLayer>
        <View ref={surface} style={s.page} onLayout={onLayout}>
          <ScrollView
            ref={scroll}
            style={s.list}
            contentContainerStyle={[s.pageList, { paddingBottom: bar + pad }]}
            keyboardShouldPersistTaps="always"
            onScrollBeginDrag={() => { if (menu) setMenu(null); }}
          >
            {threadHeader}
            {sortRow}
            <View style={s.pageRows}>{body}</View>
          </ScrollView>
          {/* The site pins this box to the foot of the window at `bottom:
              var(--keyboard-bottom)` and lets the thread keep its own scroller, so the
              field holds still while the keys push the band up. The thread reserves the
              bar's own measured height, because the suggestion row and the reply banner
              make it taller than the 84px the site's stylesheet names. */}
          <View style={[s.pin, { bottom: pad }]} onLayout={onBar}>
            {composer}
          </View>
          {reporting !== null && (
            <ReportSheet
              targetType="comment"
              targetId={String(reporting)}
              onClose={() => setReporting(null)}
              onToast={onToast}
            />
          )}
        </View>
      </ReactionTrayLayer>
    );
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={requestClose}>
      <ReactionTrayLayer>
        <Animated.View
          ref={surface}
          pointerEvents={closing ? 'none' : 'auto'}
          onLayout={onLayout}
          style={[s.overlay, { opacity: shade.current, paddingBottom: pad }]}
        >
          <Pressable style={s.shade} onPress={requestClose} accessibilityLabel={t('close')} />
          <Animated.View
            style={[
              s.sheet,
              {
                backgroundColor: theme.paper,
                // The site's own sheet: full height of the band the keys leave, capped at
                // 88% of it, so the grip and the close button stay under a thumb.
                height: '88%',
                opacity: rise.current,
                // Only the way out travels: `commentSheetOut` pushes the panel down by its
                // own height while the overlay fades. On the way in it does not move.
                transform: [{ translateY: down.current.interpolate({ inputRange: [0, 1], outputRange: [0, Dimensions.get('screen').height] }) }],
              },
            ]}
          >
            <Pressable onPress={requestClose} accessibilityRole="button" accessibilityLabel={t('close')}>
              <View style={[s.grip, { backgroundColor: theme.muted }]} />
            </Pressable>
            {heading}
            {sortRow}
            <ScrollView
              ref={scroll}
              style={s.list}
              contentContainerStyle={s.listBody}
              // `handled` lets the list claim a touch that is not on the field, and claiming
              // it is how the field gets blurred: every hold on a Like, and every tap of a
              // face already left on a comment, took the keys down before the tray could
              // rise. `always` leaves the press with the row that was touched, which is what
              // the site's own thread does with a caret already in the box.
              keyboardShouldPersistTaps="always"
              onScrollBeginDrag={() => { if (menu) setMenu(null); }}
            >
              {body}
            </ScrollView>
            {composer}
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
      </ReactionTrayLayer>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  shade: { ...StyleSheet.absoluteFill },
  sheet: {
    width: '100%', maxWidth: 560,
    borderTopLeftRadius: 20, borderTopRightRadius: 20,
    shadowColor: '#000', shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: -12 },
    elevation: 24, overflow: 'hidden',
  },
  // The thread the post page carries: one scroller for the post and its comments, and
  // the compose bar pinned over the foot of the screen, the way the site's
  // `.post-page-comments .comments-compose { position: fixed; bottom: var(--keyboard-bottom) }`
  // reads. The scroller reserves the bar's own measured height: the site's stylesheet
  // names 84px, but the suggestion row and the reply banner live inside this bar too,
  // so the number that keeps the last comment's Like and Reply clear is only the
  // layout's to know.
  page: { flex: 1 },
  pin: { position: 'absolute', left: 0, right: 0, zIndex: 100 },
  pinShadow: {
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: -4 },
    elevation: 6,
  },
  pageList: {},
  pageRows: { paddingHorizontal: 14, paddingTop: 2 },

  grip: { width: 36, height: 4, borderRadius: 4, opacity: 0.5, alignSelf: 'center', marginTop: 10, marginBottom: 4 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  icons: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconBtn: { padding: 3, borderRadius: 999 },
  headCount: { fontSize: 13, fontWeight: '600' },
  close: { padding: 6 },

  sortRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  sortLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sortLabel: { fontSize: 13, fontWeight: '700' },
  sortBtn: { paddingHorizontal: 4, paddingVertical: 2 },
  sortText: { fontSize: 13 },
  sortCount: { fontSize: 13 },

  list: { flex: 1 },
  listBody: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 16, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  idLink: { borderRadius: 9 },
  idPressed: { opacity: 0.6 },
  replyRow: { marginBottom: 10 },
  content: { flex: 1, minWidth: 0 },
  bubble: { borderRadius: 16, borderTopLeftRadius: 0, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 6, alignSelf: 'flex-start', maxWidth: '100%' },
  bubbleHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  author: { fontSize: 13, fontWeight: '700', maxWidth: 190 },
  authorChip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderWidth: 1, borderRadius: 999, paddingLeft: 7, paddingRight: 7, paddingTop: 1, paddingBottom: 2 },
  authorChipText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.2 },
  bubbleText: { fontSize: 14, lineHeight: 20, marginTop: 3 },

  meta: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 6 },
  time: { fontSize: 12 },
  metaBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 5 },
  metaText: { fontSize: 13, fontWeight: '600' },
  pressed: { opacity: 0.55 },
  dotWrap: { flexShrink: 0 },
  dot: { padding: 4 },
  pop: {
    minWidth: 150,
    borderWidth: 1, borderRadius: 12, padding: 5,
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 18, shadowOffset: { width: 0, height: 6 }, elevation: 8,
  },
  popItem: { paddingVertical: 11, paddingHorizontal: 12, borderRadius: 7 },
  popText: { fontSize: 14, fontWeight: '600' },

  viewReplies: { flexDirection: 'row', alignItems: 'center', gap: 7, marginVertical: 2, paddingVertical: 4, alignSelf: 'flex-start' },
  viewRepliesText: { fontSize: 13, fontWeight: '700' },
  threadLine: { width: 18, height: 2, borderRadius: 2 },
  thread: { marginLeft: 6, paddingLeft: 14, borderLeftWidth: 2, marginTop: 4, marginBottom: 10 },
  moreReplies: { alignSelf: 'flex-start', paddingVertical: 4 },
  moreText: { fontSize: 13, fontWeight: '700' },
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
  replyText: { fontSize: 13, flex: 1 },

  emojiPicker: { position: 'absolute', right: 10, bottom: 78, width: 300, borderRadius: 16, borderWidth: 1, padding: 8, zIndex: 5 },
  emojiScroll: { maxHeight: 200 },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  emojiCell: { width: '12.5%', height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  emojiText: { fontSize: 22, lineHeight: 26, includeFontPadding: false },

  composeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: { flex: 1, minWidth: 0, borderRadius: 22, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, maxHeight: 96, minHeight: 40 },
  fieldTall: { paddingVertical: 11 },
  iconAction: { width: 36, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  dim: { opacity: 0.35 },

  skAvatar: { width: 30, height: 30, borderRadius: 15 },
  skLines: { flex: 1, gap: 7 },
  skBar: { height: 11, width: '62%', borderRadius: 6 },
  skBarShort: { width: '40%', height: 9 },
});
