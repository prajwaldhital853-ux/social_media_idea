import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useApp } from '../lib/AppContext';
import { API_BASE, ApiError, api } from '../lib/api';
import { Post, ReactionKind, ago, compact, mixOf } from '../lib/feed';
import {
  askGraph, cellFor, flipSave, isSaved, readSaves, setGraph, tapFollow, useGraphCell, useGraphSaves,
} from '../lib/graph';
import Avatar from './Avatar';
import Icon from './Icon';
import Popover, { type Anchor } from './Popover';
import VerifiedBadge from './VerifiedBadge';
import NoticeBanner from './NoticeBanner';
import MediaMosaic from './MediaMosaic';
import ReactionBar, { ReactionSummary } from './ReactionBar';
import CommentSheet from './CommentSheet';
import MediaViewer from './MediaViewer';
import ReactorsSheet from './ReactorsSheet';
import ReportSheet from './ReportSheet';
import PromoteSheet from './PromoteSheet';
import { useConfirm } from '../lib/ConfirmHost';
import { openPromo, pullPromos, usePromos } from '../lib/promos';
import { useShare } from '../lib/ShareHost';

/**
 * The feed's card, ported from components/PostCard.tsx at the sizes the phone
 * cascade in globals.css settles on: a paper row closed by an eight point band of
 * page colour, the author's line, two lines of caption, the shelf of media, the
 * crowd's names, then the four buttons.
 */

interface Cell {
  kind?: ReactionKind;
  n: number;
  kinds: Partial<Record<ReactionKind, number>>;
}

type Target = 'p' | number;

const keyOf = (target: Target): string => (target === 'p' ? 'p' : `m${target}`);

const shift = (
  kinds: Partial<Record<ReactionKind, number>>,
  from?: ReactionKind,
  to?: ReactionKind,
): Partial<Record<ReactionKind, number>> => {
  const out = { ...kinds };
  if (from) out[from] = Math.max(0, (out[from] || 0) - 1);
  if (to) out[to] = (out[to] || 0) + 1;
  return out;
};

const TOKEN = /(#[^\s#]+|@[\w]+)/g;

interface Props {
  post: Post;
  onToast: (message: string) => void;
  onNeedSignIn: () => void;
  /** A block takes the author's rows off the list the reader is looking at. */
  onBlock: (authorId: number) => void;
  /** The card on a post's own page: it is the whole post already, so it opens nothing. */
  featured?: boolean;
  /** The comments button on that page walks down to the thread instead of raising a sheet. */
  onOpenThread?: () => void;
  /** The row this card took out of the list, so the page can lower its own counter. */
  onDeleted?: (postId: number) => void;
}

/**
 * Whether a caption ran past the two lines the card gives it. The answer is kept per
 * post because a list recycles its rows: measured again on every recycle, the row would
 * be short, then tall, which is the jump a reverse scroll used to shake with.
 */
const overflow = new Map<number, boolean>();

/**
 * The caption, clamped to two lines until the reader asks for the rest. The site
 * offers the toggle only to a caption that truly overflows, so the row measures the
 * whole text against its own box once, quietly, before deciding.
 */
function Caption({ id, text, onOpenTag }: { id: number; text: string; onOpenTag: (token: string) => void }) {
  const { theme } = useApp();
  const [seen, setSeen] = useState(id);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState<boolean | null>(overflow.get(id) ?? null);
  if (seen !== id) {
    setSeen(id);
    setExpanded(false);
    setOverflows(overflow.get(id) ?? null);
  }
  const body = text.split(TOKEN).map((part, i) => {
    if (part.startsWith('#') || part.startsWith('@')) {
      return (
        <Text key={i} style={{ color: theme.brand }} onPress={() => onOpenTag(part)}>
          {part}
        </Text>
      );
    }
    return <Text key={i}>{part}</Text>;
  });
  return (
    <View style={s.caption}>
      <Text numberOfLines={expanded ? undefined : 2} style={[s.text, { color: theme.ink }]}>
        {body}
      </Text>
      {overflows === null && (
        <Text
          importantForAccessibility="no"
          onTextLayout={e => {
            const past = e.nativeEvent.lines.length > 2;
            overflow.set(id, past);
            setOverflows(past);
          }}
          style={[s.text, s.twin, { color: theme.ink }]}
        >
          {body}
        </Text>
      )}
      {overflows && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded(v => !v)}
          hitSlop={6}
          style={s.toggle}
        >
          <Text allowFontScaling={false} style={[s.toggleText, { color: theme.muted }]}>
            {expanded ? 'See less' : 'See more'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * The squeeze a button gives under a thumb, which is what the site's `:active` rules
 * are. A press answers on the touch itself rather than after the write it asked for.
 */
function usePop(from = 0.92) {
  const v = useRef(new Animated.Value(1)).current;
  const press = useCallback(() => {
    v.setValue(from);
    Animated.spring(v, { toValue: 1, friction: 4, tension: 220, useNativeDriver: true }).start();
  }, [from, v]);
  return { press, style: { transform: [{ scale: v }] } };
}

function PostCard({ post, onToast, onNeedSignIn, onBlock, featured, onOpenThread, onDeleted }: Props) {
  const { theme, me, lang, t, featureLock, suspensionLock } = useApp();
  const router = useRouter();
  const share = useShare();
  const confirm = useConfirm();
  // A card only reads the campaign rows for its own post, so only the author's own
  // cards join the promo room: a desk answer landing re-renders those, not the shelf.
  const own = !!me && me.id === post.authorId;
  // The card answers for one author's pill and one post's bookmark, so it listens to
  // those two keys only: an answer landing for anybody else's row leaves this card alone.
  useGraphCell(post.username);
  useGraphSaves(post.id);
  usePromos(own);
  // The screen the popover has to stay inside. Read once per card as a subscription rather
  // than asked of the layout module on every render of every card on the shelf.
  const win = useWindowDimensions();
  const [live, setLive] = useState<Record<string, Cell>>({});
  const [added, setAdded] = useState(0);
  const [shares, setShares] = useState(post.shareCount);
  const [menuAt, setMenuAt] = useState<Anchor | null>(null);
  const [whyAt, setWhyAt] = useState<Anchor | null>(null);
  const [promoHidden, setPromoHidden] = useState(false);
  const [thread, setThread] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);
  const [reactors, setReactors] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const menuBtn = useRef<React.ComponentRef<typeof View>>(null);
  const whyBtn = useRef<React.ComponentRef<typeof View>>(null);
  const followPop = usePop();
  const savePop = usePop();

  /** A popover is placed by the button that opened it, measured before it shows. */
  const showAt = (node: React.ComponentRef<typeof View>, set: (a: Anchor) => void) => {
    node.measureInWindow((x, y, w, h) => set({ x, y, w, h }));
  };

  const cellOf = useCallback((target: Target): Cell => {
    const known = live[keyOf(target)];
    if (known) return known;
    if (target === 'p') {
      return { kind: post.myReaction, n: post.likeCount, kinds: post.reactionKinds };
    }
    return {
      kind: post.myMediaReactions[target],
      n: post.media[target]?.likeCount || 0,
      kinds: post.mediaKinds[target] || {},
    };
  }, [live, post]);

  // The follow graph answers for a seat only: the door refuses a guest, and the
  // card paints the button as though nobody were following yet.
  useEffect(() => {
    if (!me) return;
    askGraph(post.username);
  }, [me, post.username]);

  useEffect(() => {
    if (me) readSaves();
  }, [me]);

  // The reader's own campaigns are what the owner menu is built from, so only an own
  // card asks: a shelf of other people's posts costs no read and no re-render.
  useEffect(() => {
    if (me && own) void pullPromos(String(me.id));
  }, [me, own]);

  // A suspended post leaves every reader's view and stays for its author as the
  // reminder of why. The server closes every door through it, so the card names the
  // refusal at the touch instead of sending a write that only comes back as an error.
  const suspOff = suspensionLock('post', post.status);
  const held = () => {
    if (!suspOff) return false;
    onToast(suspOff.msg);
    return true;
  };
  const promo = post.promo;
  const promoId = post.promoId;
  // The owner's menu is written from the campaigns this seat ordered, the way the market
  // page writes its own: a post with a run on it is not bought twice, one that is still
  // with the desk says so, and an edit under a live campaign would change what people are
  // being shown without a fresh review.
  const campaign = own ? openPromo(post.id) : undefined;
  const waiting = campaign?.status === 'pending' ? campaign : undefined;
  const editOff = campaign ? { msg: t('promoEditHold', { what: t('dpost') }) } : null;
  const promoOff = featureLock('promotion');
  const paid = !!promo || post.promoted;
  const media = post.media;
  const total = cellOf('p').n + media.reduce((n, _, i) => n + cellOf(i).n, 0);
  const mix = mixOf(cellOf('p').kinds, media.map((_, i) => cellOf(i).kinds));
  const commentCount = Math.max(0, post.commentCount + added);
  const saved = isSaved(post.id);
  const graph = cellFor(post.username);
  const asked = !!graph && graph.follow !== 'none';

  /** The names the line prints. The reader's own take comes first, as on the site. */
  const people = (() => {
    const rows = post.people.map(p => ({ name: p.name, me: p.me }));
    if (cellOf('p').kind && !rows.some(r => r.me)) return [{ name: '', me: true }, ...rows];
    return rows;
  })();

  /** A tap leaves the feed for the thing somebody paid for. Nobody waits on the tally. */
  const track = (kind: 'click' | 'profile') => {
    if (!promoId || own) return;
    void api.post(`/api/promotions/${promoId}/track/`, { event: kind }).catch(() => { /* the tap happened anyway */ });
  };

  const applyReact = (target: Target, kind: ReactionKind) => {
    if (!me) { onNeedSignIn(); return; }
    const now = cellOf(target);
    const off = now.kind === kind;
    const nextKind = off ? undefined : kind;
    const next: Cell = {
      kind: nextKind,
      n: Math.max(0, now.n + ((nextKind ? 1 : 0) - (now.kind ? 1 : 0))),
      kinds: shift(now.kinds, now.kind, nextKind),
    };
    const id = keyOf(target);
    setLive(prev => ({ ...prev, [id]: next }));
    const targetType = target === 'p' ? 'post' : 'media';
    const targetId = target === 'p' ? String(post.id) : `${post.id}#m${target}`;
    const run = off
      ? api.del('/api/reactions/toggle/', { target_type: targetType, target_id: targetId })
      : api.post('/api/reactions/', { target_type: targetType, target_id: targetId, kind });
    run.catch((err) => {
      setLive(prev => ({ ...prev, [id]: now }));
      onToast(err instanceof ApiError ? err.detail : 'Sign in to react.');
    });
  };

  /**
   * The record of a share that left. A link handed to another app has no name to carry
   * and counts once; a send to people is judged one person at a time by the server, so
   * the number waits for its answer rather than jumping and being clawed back.
   */
  const recordShare = async (people?: number[]) => {
    if (!people) setShares(n => n + 1);
    try {
      const row = await api.post<{ share_count?: number }>(`/api/posts/${post.id}/share/`, people ? { with: people.map(String) } : {});
      if (typeof row?.share_count === 'number') setShares(row.share_count);
    } catch { /* the link left anyway; the next read settles the number */ }
  };

  /**
   * Opening the sheet is not a share, and neither is a sheet the reader closed
   * without sending: the number moves only once the link actually left. The desk's
   * ceiling is asked first, so a share past it stops at the button.
   */
  const doShare = async () => {
    try {
      const gate = await api.get<{ allowed?: boolean; detail?: string }>(`/api/posts/${post.id}/share/`);
      if (gate?.allowed === false) { onToast(gate.detail || 'Wait a moment and share again.'); return; }
    } catch { /* a desk that will not answer is no reason to stop a person sharing */ }
    share.open({
      url: `${API_BASE}/post/${post.id}`,
      title: `${post.name || post.username} on Exposing`,
      text: post.text.slice(0, 140),
      preview: {
        title: post.name || post.username,
        subtitle: post.text.slice(0, 120),
        image: still?.src,
        video: still ? undefined : clip?.src,
      },
      onShared: people => void recordShare(people),
      onToast,
    });
  };

  /** The same three lines the site's Copy runs: write, say so, and name the link if writing was refused. */
  const copyLink = async () => {
    setMenuAt(null);
    const url = `${API_BASE}/post/${post.id}`;
    try {
      await Clipboard.setStringAsync(url);
      onToast(t('linkCopied'));
    } catch {
      onToast(url);
    }
  };

  const block = async () => {
    setMenuAt(null);
    const before = cellFor(post.username);
    setGraph(post.username, { follow: before?.follow || 'none', blocked: true });
    try {
      await api.post('/api/blocks/', { username: post.username });
      onBlock(post.authorId);
      onToast('Blocked. Their posts are out of your feed.');
    } catch (err) {
      setGraph(post.username, before || { follow: 'none', blocked: false });
      onToast(err instanceof ApiError ? err.detail : 'Could not block.');
    }
  };

  const unblock = async () => {
    setMenuAt(null);
    const before = cellFor(post.username);
    setGraph(post.username, { follow: before?.follow || 'none', blocked: false });
    try {
      await api.del(`/api/blocks/${post.username}/`);
      onToast('Unblocked.');
    } catch (err) {
      setGraph(post.username, before || { follow: 'none', blocked: true });
      onToast(err instanceof ApiError ? err.detail : 'Could not unblock.');
    }
  };

  /**
   * The composer, opened over this row. The site hands the same draft to the same form;
   * the app's composer is a page, so the post's id rides along as the parameter that
   * turns a publish into a PATCH.
   */
  const editPost = () => {
    router.push(`/create?post=${post.id}`);
  };

  /** The same answers the market page gives for an advert's own campaign. */
  const askPromote = () => {
    if (suspOff) { onToast(suspOff.msg); return; }
    if (promoOff) { onToast(promoOff.msg); return; }
    if (waiting) { onToast(t('promoWaiting', { what: t('dpost') })); return; }
    setPromoting(true);
  };

  /**
   * The row leaves once the server has it, rather than at the tap as on the site: the two
   * refusals the site's snapshot exists to undo, a campaign and a suspension, are both
   * answered here before anything moves, so what is left is a write that either lands or
   * says why it did not.
   */
  const del = async () => {
    if (campaign) { onToast(t('promoDeleteHold')); return; }
    try {
      await api.del(`/api/posts/${post.id}/`);
      onDeleted?.(post.id);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'The post is still up.');
    }
  };

  const openTag = (token: string) => {
    if (token.startsWith('#')) router.push(`/search?q=${encodeURIComponent(token)}`);
    else router.push(`/u/${token.slice(1)}`);
  };

  const openProfile = () => {
    track('profile');
    router.push(`/u/${post.username}`);
  };

  const askText = post.text.trim() ? t('promoAsk', { text: post.text.trim().slice(0, 80) }) : t('promoAskBare');
  const openAsk = () => {
    track('click');
    if (!me) { onNeedSignIn(); return; }
    // The app has its own inbox now, so the paid tap stays inside it: the question and
    // the campaign id ride the same params the site's thread reads.
    router.push(`/messages/${post.username}?seed=${encodeURIComponent(askText)}${promoId ? `&promo=${promoId}` : ''}`);
  };

  // The campaign row the site prints inside its own disclosure.
  const target = promo
    ? [
      promo.category ? `#${promo.category}` : '',
      `${promo.ageMin || 0}\u2013${promo.ageMax || 0}`,
      promo.country || t('allLocations'),
    ].filter(Boolean).join(' \u00b7 ') + (promo.cities?.length ? `: ${promo.cities.join(', ')}` : '')
    : '';

  /**
   * A tap anywhere on the card leaves the feed for the post's own page, which is what
   * the site's card does. The buttons inside it take the touch themselves, so a tap on
   * one of them never reaches this.
   */
  const onBody = () => {
    if (menuAt) { setMenuAt(null); return; }
    if (whyAt) { setWhyAt(null); return; }
    if (featured) return;
    router.push(`/post/${post.id}`);
  };

  /** On the post's page the thread is already on screen, so the button walks down to it. */
  const toggleThread = () => {
    if (featured) { onOpenThread?.(); return; }
    setThread(v => !v);
  };

  /**
   * The site's grey-with-a-reason row: a door the desk or a campaign closed keeps its
   * place in the menu and answers with the sentence, which is what tells the author to
   * end the run before editing rather than leaving them to guess at a missing button.
   */
  const menuRow = (label: string, run: () => void, off?: { msg: string } | null, danger?: boolean) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off }}
      onPress={() => {
        setMenuAt(null);
        if (off) { onToast(off.msg); return; }
        run();
      }}
      style={s.menuItem}
    >
      <Text allowFontScaling={false} style={[s.menuText, { color: off ? theme.muted : danger ? theme.brand : theme.ink }]}>
        {label}
      </Text>
    </Pressable>
  );

  if (promoHidden) return null;
  const still = media.find(m => m.kind === 'image');
  const clip = media.find(m => m.kind === 'video');

  return (
    <View style={[s.card, { borderBottomColor: theme.canvas }]}>
      <Pressable onPress={onBody} style={s.body}>
        {paid && (
          <View style={s.promotedRow}>
            <View style={s.promotedChip}>
              <Icon name="chart" size={14} color={theme.amberInk} />
              <Text allowFontScaling={false} style={[s.promotedText, { color: theme.amberInk }]}>{t('promoted')}</Text>
            </View>
            <View ref={whyBtn} style={s.promotedWhy}>
              <Pressable
                accessibilityRole="button"
                onPress={() => (whyAt ? setWhyAt(null) : showAt(whyBtn.current!, setWhyAt))}
                hitSlop={6}
              >
                <Text allowFontScaling={false} style={[s.promotedText, { color: theme.muted }]}>{t('whySee')}</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={s.top}>
          <Pressable accessibilityRole="button" accessibilityLabel={post.username} onPress={openProfile} style={s.avatar}>
            <Avatar person={{ id: post.authorId, name: post.name, username: post.username, avatar: post.avatar }} size={40} />
          </Pressable>
          <View style={s.content}>
            <View style={s.header}>
              <Pressable accessibilityRole="link" onPress={openProfile} style={s.name} hitSlop={4}>
                <Icon name="edit" size={13} color={theme.titleLink} style={s.pencil} />
                <Text allowFontScaling={false} numberOfLines={1} style={[s.nameText, { color: theme.titleLink }]}>
                  {post.name || post.username}
                </Text>
              </Pressable>
              {post.verified && <VerifiedBadge size={18} />}
              {!!post.activity && (
                <Text allowFontScaling={false} numberOfLines={1} style={[s.activity, { color: theme.muted }]}>
                  {t(post.activity === 'cover' ? 'updatedCover' : 'updatedProfile')}
                </Text>
              )}
              {(!!post.place || !!post.mood) && (
                <Text allowFontScaling={false} numberOfLines={1} style={[s.context, { color: theme.muted }]}>
                  {post.place ? (
                    <Text onPress={() => router.push(`/search?q=${encodeURIComponent(post.place || '')}`)}>
                      {`at ${post.place}`}
                    </Text>
                  ) : null}
                  {post.place && post.mood ? ' ' : ''}
                  {post.mood ? <Text style={{ fontWeight: '600' }}>{`feeling ${post.mood}`}</Text> : ''}
                </Text>
              )}
              {!own && !asked && (
                <Animated.View style={[s.pop, followPop.style]}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { if (!me) { onNeedSignIn(); return; } void tapFollow(post.username, onToast); }}
                    onPressIn={followPop.press}
                    style={({ pressed }) => [s.follow, pressed ? s.soft : null]}
                    hitSlop={4}
                  >
                    <Text allowFontScaling={false} style={[s.followText, { color: theme.red }]}>{t('follow')}</Text>
                  </Pressable>
                </Animated.View>
              )}
              {!paid && (
                <Text allowFontScaling={false} style={[s.time, { color: theme.muted }]}>{` \u00b7 ${ago(post.ts, lang)}`}</Text>
              )}
              {post.audience === 'followers' && (
                <Icon name="users" size={13} color={theme.muted} />
              )}
              {post.edited && (
                <Text allowFontScaling={false} style={[s.edited, { color: theme.ink }]}>{` \u00b7 ${t('edited')}`}</Text>
              )}
              <View ref={menuBtn} style={s.menuWrap}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="More"
                  onPress={() => {
                    if (menuAt) { setMenuAt(null); return; }
                    setWhyAt(null);
                    // The owner's doors are written from the campaigns this seat holds, and a
                    // decision the desk made is not on this phone until it is read again. The
                    // ask is free while the answer is fresh, so opening the menu is the moment
                    // to look rather than leaving a post held by a campaign that was refused.
                    if (own && me) void pullPromos(String(me.id));
                    if (menuBtn.current) showAt(menuBtn.current, setMenuAt);
                  }}
                  style={s.menuBtn}
                  hitSlop={4}
                >
                  <Icon name="dots" size={24} color={theme.ink} />
                </Pressable>
              </View>
            </View>

            {!post.notices.length && post.status !== 'live' && (
              <View style={[s.stateNote, { backgroundColor: theme.brandTint, borderLeftColor: theme.brand }]}>
                <Text style={[s.stateText, { color: theme.ink }]}>{t(post.status === 'removed' ? 'removed' : 'hidden')}</Text>
              </View>
            )}

            {!!post.text && <Caption id={post.id} text={post.text} onOpenTag={openTag} />}
          </View>
        </View>

        {!!post.notices.length && (
          <View style={s.notices}>
            <NoticeBanner notices={post.notices} />
          </View>
        )}
      </Pressable>

      {!!media.length && (
        <View style={suspOff ? s.heldMedia : null}>
          <MediaMosaic
            media={media}
            onOpen={(i) => { track('click'); setViewer(i); }}
            onOpenClip={(i) => {
              track('click');
              // A lone clip is a reel the card is showing: the site sends that tap to
              // the reel shelf. A clip tiled among pictures stays in the gallery.
              if (media.length === 1) router.push(`/video?reel=${post.id}-${i}`);
              else setViewer(i);
            }}
          />
        </View>
      )}

      <Pressable onPress={onBody} style={s.body}>
        {paid && !own && (
          <View style={s.cta}>
            <Text style={[s.ctaCopy, { color: theme.muted }]}>{t('promoTagline')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={openAsk}
              style={({ pressed }) => [s.ctaBtn, { backgroundColor: theme.surface }, pressed ? s.pressed : null]}
            >
              <Icon name="msg" size={17} color={theme.ink} />
              <Text allowFontScaling={false} style={[s.ctaText, { color: theme.ink }]}>{t('messageNow')}</Text>
            </Pressable>
          </View>
        )}

        {total > 0 && (
          <View style={s.reactionRow}>
            <ReactionSummary mix={mix} people={people} total={total} onOpen={() => setReactors(true)} />
          </View>
        )}

        <View style={s.actions}>
          <ReactionBar
            kind={cellOf('p').kind}
            count={total}
            signedIn={!!me}
            lock={suspOff}
            onToast={onToast}
            onReact={kind => applyReact('p', kind)}
            onNeedSignIn={onNeedSignIn}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Comments"
            onPress={() => { if (held()) return; toggleThread(); }}
            style={({ pressed }) => [
              s.action,
              pressed ? s.soft : null,
              suspOff ? s.heldAction : null,
              thread && !suspOff ? { backgroundColor: theme.brandTint } : null,
            ]}
          >
            <Icon name="comment" size={22} color={thread && !suspOff ? theme.brand : theme.actionInk} />
            <Text allowFontScaling={false} style={[s.actionText, { color: thread && !suspOff ? theme.brand : theme.actionInk }]}>
              {commentCount > 0 ? compact(commentCount) : ''}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share post"
            onPress={() => { if (held()) return; void doShare(); }}
            style={({ pressed }) => [s.action, pressed ? s.pressed : null, suspOff ? s.heldAction : null]}
          >
            <Icon name="share" size={22} color={theme.actionInk} />
            <Text allowFontScaling={false} style={[s.actionText, { color: theme.actionInk }]}>
              {shares > 0 ? compact(shares) : ''}
            </Text>
          </Pressable>
          <Animated.View style={[s.save, savePop.style]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={saved ? t('unsave') : t('savePost')}
              accessibilityState={{ selected: saved }}
              onPress={() => {
                if (held()) return;
                if (!me) { onNeedSignIn(); return; }
                const was = isSaved(post.id);
                // The word lands with the touch rather than after the write: the bookmark
                // on the card has already moved, and a door that refuses answers in its
                // own toast a moment later.
                onToast(was ? t('unsave') : t('saved'));
                void flipSave(post.id, onToast);
              }}
              onPressIn={savePop.press}
              style={({ pressed }) => [s.action, pressed ? s.soft : null, suspOff ? s.heldAction : null]}
            >
              <Icon name={saved ? 'bookmarkFill' : 'bookmark'} size={22} color={saved && !suspOff ? theme.brand : theme.actionInk} />
            </Pressable>
          </Animated.View>
        </View>

        {total === 0 && (
          <Text allowFontScaling={false} style={[s.firstLike, { color: theme.muted }]}>
            {'Be first one to like this.'}
          </Text>
        )}
      </Pressable>

      {menuAt && (
        <Popover anchor={menuAt} width={170} screen={win} onClose={() => setMenuAt(null)}>
          <View style={[s.menu, { backgroundColor: theme.paper, borderColor: theme.line }]}>
            <Pressable accessibilityRole="button" onPress={() => void copyLink()} style={s.menuItem}>
              <Text allowFontScaling={false} style={[s.menuText, { color: theme.ink }]}>{t('copyLink')}</Text>
            </Pressable>
            {own && !me?.private && (!campaign || waiting) && menuRow(
              t('promote'),
              askPromote,
              promoOff || suspOff,
            )}
            {own && menuRow(t('edit'), editPost, editOff || suspOff)}
            {own && menuRow(t('del'), () => confirm.ask(t('confirmDelete'), () => void del()), suspOff, true)}
            {!own && (
              <Pressable
                accessibilityRole="button"
                onPress={() => { setMenuAt(null); if (!me) { onNeedSignIn(); return; } setReporting(true); }}
                style={s.menuItem}
              >
                <Text allowFontScaling={false} style={[s.menuText, { color: theme.ink }]}>{t('report')}</Text>
              </Pressable>
            )}
            {!own && me && !graph?.blocked && (
              <Pressable accessibilityRole="button" onPress={() => void block()} style={s.menuItem}>
                <Text allowFontScaling={false} style={[s.menuText, { color: theme.brand }]}>{t('block')}</Text>
              </Pressable>
            )}
            {!own && me && graph?.blocked && (
              <Pressable accessibilityRole="button" onPress={() => void unblock()} style={s.menuItem}>
                <Text allowFontScaling={false} style={[s.menuText, { color: theme.ink }]}>{t('unblock')}</Text>
              </Pressable>
            )}
          </View>
        </Popover>
      )}

      {whyAt && (
        <Popover anchor={whyAt} width={300} align="left" gap={8} screen={win} onClose={() => setWhyAt(null)}>
          <View style={[s.promotedPop, { backgroundColor: theme.paper, borderColor: theme.line }]}>
            <Text style={[s.promotedCopy, { color: theme.ink }]}>{me ? t('promoWhy') : t('promoWhyGuest')}</Text>
            {!!target && <Text style={[s.promotedCopy, { color: theme.muted }]}>{target}</Text>}
            {!own && (
              <Pressable
                accessibilityRole="button"
                style={[s.menuItem, { borderTopColor: theme.line, borderTopWidth: 1 }]}
                onPress={() => { setPromoHidden(true); setWhyAt(null); onToast(t('promoHidden')); }}
              >
                <Text allowFontScaling={false} style={[s.menuText, { color: theme.ink }]}>{t('hidePromo')}</Text>
              </Pressable>
            )}
          </View>
        </Popover>
      )}

      {thread && (
        <CommentSheet
          postId={post.id}
          hold={suspOff?.msg ?? null}
          total={commentCount}
          mix={mix}
          reactionCount={total}
          myReaction={cellOf('p').kind}
          onReact={kind => applyReact('p', kind)}
          onCount={delta => setAdded(a => a + delta)}
          onClose={() => setThread(false)}
          onToast={onToast}
        />
      )}

      {viewer !== null && media[viewer] && (
        <MediaViewer
          post={post}
          index={viewer}
          media={media}
          signedIn={!!me}
          onNeedSignIn={onNeedSignIn}
          tally={(i) => {
            const cell = cellOf(i);
            return { count: cell.n, mix: mixOf(cell.kinds), mine: cell.kind };
          }}
          onReact={(i, kind) => applyReact(i, kind)}
          onComment={(_, delta) => setAdded(a => a + delta)}
          onShare={() => { setViewer(null); void doShare(); }}
          onClose={() => setViewer(null)}
          onToast={onToast}
        />
      )}

      {reactors && (
        <ReactorsSheet
          postId={post.id}
          total={total}
          counts={cellOf('p').kinds}
          onClose={() => setReactors(false)}
          onToast={onToast}
        />
      )}

      {reporting && (
        <ReportSheet
          targetType="post"
          targetId={String(post.id)}
          onClose={() => setReporting(false)}
          onToast={onToast}
        />
      )}

      {promoting && (
        <PromoteSheet
          postId={post.id}
          onClose={() => setPromoting(false)}
          onToast={onToast}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  // .post: 14/12/10 padding and the band of page colour that separates one card
  // from the next. The seven point air between the parts is carried by the two
  // blocks the shelf of media sits between.
  card: {
    paddingTop: 14,
    paddingHorizontal: 12,
    paddingBottom: 10,
    gap: 7,
    borderBottomWidth: 8,
  },
  body: { gap: 7 },

  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  avatar: { width: 40, height: 40, flexShrink: 0 },
  content: { flex: 1, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 3, flexWrap: 'nowrap' },
  name: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0 },
  nameText: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  pencil: { marginRight: 4 },
  activity: { fontSize: 13, fontWeight: '600', flexShrink: 1 },
  context: { fontSize: 13, flexShrink: 1 },
  follow: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 7, flexShrink: 0 },
  followText: { fontSize: 13.5, fontWeight: '800' },
  time: { fontSize: 10, flexShrink: 0 },
  edited: { fontSize: 15, flexShrink: 0 },
  menuWrap: { marginLeft: 'auto', flexShrink: 0 },
  menuBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  menu: {
    minWidth: 170,
    padding: 5,
    borderRadius: 12,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  menuItem: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 7 },
  menuText: { fontSize: 13 },

  promotedRow: { flexDirection: 'row', alignItems: 'center', gap: 10, position: 'relative' },
  promotedChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  promotedText: { fontSize: 11 },
  promotedWhy: { marginLeft: 'auto' },
  promotedPop: {
    maxWidth: 300,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  promotedCopy: { fontSize: 12.5, lineHeight: 18 },

  stateNote: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderLeftWidth: 3,
    borderRadius: 4,
    marginVertical: 8,
  },
  stateText: { fontSize: 13 },

  caption: { marginTop: 1, marginBottom: 6, position: 'relative' },
  text: { fontSize: 14, lineHeight: 21 },
  twin: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  toggle: { paddingVertical: 2, alignSelf: 'flex-start' },
  toggleText: { fontSize: 12, fontWeight: '600' },

  // The site gives a notice no margin of its own inside a post; the shared banner
  // carries ten, so the card takes it back.
  notices: { marginBottom: -10 },

  cta: { gap: 7, paddingTop: 8, paddingHorizontal: 10 },
  ctaCopy: { fontSize: 12.5, lineHeight: 17.5 },
  ctaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  ctaText: { fontSize: 14, fontWeight: '800' },

  reactionRow: { marginTop: -1, marginBottom: -11 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 2 },
  action: {
    minWidth: 52,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  actionText: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  save: { marginLeft: 'auto' },
  // The node that carries a squeeze: an animated transform belongs to an Animated
  // view, and a plain Pressable rejects one — it reads the value, not the node.
  pop: { flexShrink: 0 },
  pressed: { transform: [{ scale: 0.95 }], opacity: 0.9 },
  // The buttons that squeeze under a thumb carry their own transform, so their pressed
  // state is only ever the fade: two transforms in one style list, and the last wins.
  soft: { opacity: 0.72 },
  // A suspended row keeps its place on its author's screen and goes quiet: the
  // pictures lose their reach, the buttons dim, and the sentence over them says why.
  heldMedia: { opacity: 0.55 },
  heldAction: { opacity: 0.45 },
  firstLike: { paddingLeft: 6, marginTop: -5, marginBottom: 3, fontSize: 10, lineHeight: 14 },
});

export default React.memo(PostCard);
