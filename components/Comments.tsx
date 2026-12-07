'use client';

import { useEffect, useRef, useState, useMemo, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useApp } from '@/lib/AppContext';
import { ago, capWords, uid, WORD_CHARS, REACTIONS, reactionMeta } from '@/lib/utils';
import { Comment, ReactionKind } from '@/lib/types';
import { IC } from '@/lib/icons';
import { commentsFragment, forgetLists, loadList, loadMoreList, pushListRow, removeListRow, useList } from '@/lib/lists';
import { useBackClose, closeLayerWithoutBack } from '@/lib/useBackClose';
import { useWindowed } from '@/lib/useWindowed';
import Avatar from './Avatar';
import VerifiedBadge from './VerifiedBadge';
import ReactionButton from './ReactionButton';
import ReactionIcon from './ReactionIcon';
import NoticeBanner from './NoticeBanner';
import ReportModal from './ReportModal';
import BlockedEcho from './BlockedEcho';

const SUGGESTIONS = ['Nice!', 'Beautiful!', 'Congrats!', 'Love this!', 'Amazing!', 'So good!', 'Well done!'];
const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨', '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺', '😤', '🤯', '😋', '😘', '😜', '🤗'];
const PAGE = 4;

/**
 * Put the reader back on the control that opened a sheet without the browser
 * painting its focus ring on it. A back gesture or Escape is keyboard input to
 * Chromium, so restoring focus the plain way left the comment icon wearing a
 * brand-red oval that read as a mark on the draft that was never sent. The ring
 * is only held off until the next real key or tap.
 */
function focusQuietly(el: HTMLElement) {
  el.dataset.quietFocus = '1';
  el.focus();
  const clear = () => {
    delete el.dataset.quietFocus;
    document.removeEventListener('keydown', clear, true);
    document.removeEventListener('pointerdown', clear, true);
  };
  document.addEventListener('keydown', clear, true);
  document.addEventListener('pointerdown', clear, true);
}

/**
 * The name a reply opens with is one mention, not two words.
 *
 * `names` is every display name this page knows, because the sentence answers whoever
 * the reader tapped — which is not always the person whose thread it sits in. The
 * longest name the text opens with wins, so "@Prajwal Dhital" goes blue end to end
 * while "@sushila" keeps the plain handle rule the composer has always had.
 */
function CommentText({ text, names = [] }: { text: string; names?: string[] }) {
  const nodes: ReactNode[] = [];
  let rest = text;
  const lead = names
    .filter(Boolean)
    .map(name => `@${name}`)
    .filter(head => rest.slice(0, head.length).toLowerCase() === head.toLowerCase())
    .sort((a, b) => b.length - a.length)[0];
  if (lead) {
    nodes.push(<span className="comment-mention" key="lead">{lead}</span>);
    rest = rest.slice(lead.length);
  }
  rest.split(/(@[\w]+)/g).forEach((part, i) => {
    if (part.startsWith('@')) nodes.push(<span className="comment-mention" key={`m${i}`}>{part}</span>);
    else if (part) nodes.push(<span key={`t${i}`}>{part}</span>);
  });
  return <>{nodes}</>;
}

export default function Comments({ postId, onClose, mediaIndex }: { postId: string; onClose?: () => void; mediaIndex?: number }) {
  const { db, setDb, merge, me, addComment, deleteComment, react, myReaction, reactionCount, reactionMix, t, serverMode, showToast, suspensionLock } = useApp();
  const dbRef = useRef(db);
  dbRef.current = db;
  /**
   * Every name this page can put a face to. A reply opens with the whole display name
   * of whoever it answers, and that is not always the person whose thread it sits in,
   * so the blue run is measured against all of them rather than one guess.
   */
  const mentionNames = useMemo(
    () => Array.from(new Set(db.users.map(u => u.name).filter(Boolean))),
    [db.users],
  );
  const [text, setText] = useState('');
  const [blocked, setBlocked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [sort, setSort] = useState('newest');
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
  const [threadLimit, setThreadLimit] = useState<Record<string, number>>({});
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [menu, setMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const revealId = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const sheet = !!onClose;
  const isMedia = mediaIndex !== undefined;
  const MENU_W = 170;
  const MENU_H = 46;

  /**
   * The three-dot menu is portaled to the body and opened above the comment.
   * Inside the comments scroller it hung below the row, so opening it lengthened
   * the list and dragged the reader to the bottom of a page they did not ask to
   * move; fixed and upward, it costs the layout nothing.
   */
  const toggleMenu = (id: string, button: HTMLElement) => {
    if (menu?.id === id) { setMenu(null); return; }
    const rect = button.getBoundingClientRect();
    setMenu({
      id,
      left: Math.max(8, Math.min(rect.right - MENU_W, window.innerWidth - MENU_W - 8)),
      top: Math.max(8, rect.top - MENU_H - 6),
    });
  };

  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => {
      const node = event.target as HTMLElement;
      if (node.closest('.comment-menu') || node.closest('.post-menu-btn')) return;
      setMenu(null);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    const moved = () => setMenu(null);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved);
    };
  }, [menu]);
  const targetType = isMedia ? 'media' as const : 'post' as const;
  const targetId = isMedia ? `${postId}#m${mediaIndex}` : postId;
  // Demo mode has no server flag, so the cached post answers who owns it.
  const postAuthorId = db.posts.find(p => p.id === postId)?.uid;

  // Top-level comments are a keyset page of their own; replies live under their
  // parent so one long thread cannot push the rest of the stream off the screen.
  const streamQuery = {
    post: postId,
    top: 1,
    media_index: isMedia ? mediaIndex : undefined,
    order: sort === 'oldest' ? 'oldest' : undefined,
  };
  const stream = useList(
    `comments:${targetId}`,
    { path: '/comments/', frag: commentsFragment(me?.id || null) },
    streamQuery,
    serverMode && !!postId,
  );
  const replyDef = { path: '/comments/', frag: commentsFragment(me?.id || null) };
  const streamQueryRef = useRef(streamQuery);
  streamQueryRef.current = streamQuery;
  const targetIdRef = useRef(targetId);
  targetIdRef.current = targetId;
  const mediaRef = useRef({ isMedia, mediaIndex });
  mediaRef.current = { isMedia, mediaIndex };

  useEffect(() => {
    if (!serverMode || !me || !postId) return undefined;
    const source = new EventSource(`/api/notifications/stream/?post=${encodeURIComponent(postId)}`);
    const absorb = (raw: any) => {
      if (!raw || String(raw.post_id) !== postId) return;
      // A like under somebody else's comment is a number on a row this sheet owns.
      // The frame carries the whole tally, never a step, so a duplicate arriving on
      // a reconnect and one dropped on a busy tick both leave the page correct.
      if (raw.kind === 'reaction') {
        if (raw.target === 'comment') {
          const row = dbRef.current.comments.find(comment => comment.id === String(raw.id));
          if (row) {
            merge({ comments: [{ ...row, likes: Math.max(0, Number(raw.likes) || 0) }] });
          }
          return;
        }
        const liked = dbRef.current.posts.find(row => row.id === postId);
        if (!liked) return;
        const tally = Math.max(0, Number(raw.likes) || 0);
        if (raw.target === 'media') {
          const position = Number(raw.position);
          const media = (liked.media || []).map((m, i) => (
            i === position ? { ...m, likes: tally, reactionKinds: raw.kinds || undefined } : m
          ));
          merge({ posts: [{ ...liked, media }] });
          return;
        }
        merge({ posts: [{ ...liked, likes: tally, reactionKinds: raw.kinds || undefined }] });
        return;
      }
      if (raw.kind !== 'comment') return;
      const count = Math.max(0, Number(raw.comments) || 0);
      const post = dbRef.current.posts.find(row => row.id === postId);
      if (post) {
        // A picture wears a number of its own and the server just counted it, so
        // the badge under an open sheet says the same thing as its heading.
        const photos = raw.media_comments || {};
        const media = (post.media || []).map((m, i) => (
          photos[i] === undefined ? m : { ...m, comments: Math.max(0, Number(photos[i]) || 0) }
        ));
        merge({ posts: [{ ...post, comments: count, media }] });
      }

      if (raw.action === 'create' && raw.comment) {
        const row = raw.comment;
        const id = String(row.id);
        if (!dbRef.current.comments.some(comment => comment.id === id)) {
          merge(commentsFragment(me?.id || null)([row]));
        }
        const parentId = row.parent == null ? null : String(row.parent);
        if (parentId) {
          const parent = dbRef.current.comments.find(comment => comment.id === parentId);
          if (parent) {
            merge({ comments: [{ ...parent, replies: Math.max(0, Number(raw.parent_replies) || 0) }] });
          }
        } else {
          const rowMedia = row.media_index == null ? undefined : Number(row.media_index);
          const view = mediaRef.current;
          const matches = view.isMedia ? rowMedia === view.mediaIndex : rowMedia === undefined;
          if (matches) pushListRow(`comments:${targetIdRef.current}`, streamQueryRef.current, id);
        }
        return;
      }

      if (raw.action === 'delete') {
        const doomed: any[] = Array.isArray(raw.deleted_ids) ? raw.deleted_ids : [];
        const ids = new Set<string>(doomed.map(one => String(one)));
        if (!ids.size) return;
        ids.forEach(id => {
          const row = dbRef.current.comments.find(comment => comment.id === id);
          if (row?.parentId) {
            removeListRow(`replies:${row.parentId}`, { parent: row.parentId }, id);
          } else {
            removeListRow(`comments:${targetIdRef.current}`, streamQueryRef.current, id);
          }
          forgetLists(`replies:${id}`);
        });
        setDb(prev => ({ ...prev, comments: prev.comments.filter(comment => !ids.has(comment.id)) }));
        const parentId = raw.parent_id == null ? null : String(raw.parent_id);
        const parent = parentId ? dbRef.current.comments.find(comment => comment.id === parentId) : null;
        if (parent) {
          merge({ comments: [{ ...parent, replies: Math.max(0, Number(raw.parent_replies) || 0) }] });
        }
      }
    };
    source.addEventListener('pulse', event => {
      try { absorb(JSON.parse((event as MessageEvent).data)); } catch { /* a bad frame never closes the thread */ }
    });
    return () => source.close();
  }, [serverMode, me?.id, postId, merge]);

  // A word left on one picture of a multi-picture post is a comment on the post
  // as well, so the post's own list carries it and the picture repeats it.
  // A suspended word stays in the thread for the only person who may still read
  // it — the one who wrote it — so the reminder has somewhere to be written on.
  const allComments = db.comments.filter(c => c.pid === postId && (c.status === 'live' || c.uid === me?.id) && (!isMedia || c.mediaIndex === mediaIndex));
  const byId = new Map(allComments.map(c => [c.id, c] as [string, Comment]));
  // The server's rows in the server's order; replies join them from the cache
  // once their own thread has been opened.
  const fromServer = stream.ids.map(id => byId.get(id)).filter((c): c is Comment => !!c);
  const topLevelComments = serverMode
    ? fromServer
    : allComments.filter(c => !c.parentId).sort((a, b) => sort === 'newest' ? b.ts - a.ts : a.ts - b.ts);
  // The cached rows this sheet is about — every reply counts as a comment, even
  // while it hangs under its parent.
  const threaded = allComments.length;
  // The number the sheet is named with comes off the rows on the server, so a
  // thread opened straight from one picture says what that picture holds before
  // its replies are paged in. The cached count stands in for a build with no
  // server behind it, and for a post read before the tallies were carried.
  const own = db.posts.find(p => p.id === postId);
  // A thread under a suspended post has nowhere to write: the post is kept for its
  // author as a reminder, and the server answers a word on it with a refusal. The box
  // says so rather than offering a send that only fails.
  const heldPost = suspensionLock('post', own?.status);
  const counted = isMedia ? own?.media?.[mediaIndex as number]?.comments : own?.comments;
  const shownTotal = serverMode ? counted ?? threaded : threaded;
  const { limit: commentLimit, pending: commentsPending, sentinel: commentsSentinel, hasMore: moreComments } = useWindowed(
    topLevelComments.length, 10, `${postId}|${mediaIndex}|${sort}`,
    serverMode ? {
      hasMore: stream.hasMore, loading: stream.loading, load: stream.loadMore,
      loaded: stream.loaded, error: stream.error, retry: stream.reload,
    } : undefined,
  );

  const postReactions = serverMode
    ? []
    : db.reactions.filter(r => r.targetType === targetType && r.targetId === targetId);
  const reactionsShown = serverMode ? reactionCount(targetType, targetId) : postReactions.length;
  // The API build ships tallies, not reaction rows, so db.reactions is empty
  // here and the kinds have to come from the mix, which reads them.
  const postKinds = reactionMix(targetType, targetId).map(m => m.kind);
  // Every face is on offer, not only the ones this post already collected: a box
  // that shows a single emoji because one person reacted reads as a broken picker.
  const quickKinds = [...postKinds, ...REACTIONS.map(r => r.kind).filter(kind => !postKinds.includes(kind))];
  const myPostReaction = myReaction(targetType, targetId);

  const requestClose = () => {
    if (!sheet) { close.current?.(); return; }
    if (closeTimer.current) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => close.current?.(), 210);
  };
  useBackClose(sheet, requestClose);

  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  // The box grows with the draft, so Enter opens a line instead of being lost.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  useEffect(() => {
    if (!sheet) return;
    const previous = document.activeElement as HTMLElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      // A hand tap leaves no element focused, so only a real opener gets it back.
      if (previous && previous !== document.body) focusQuietly(previous);
    };
  }, [sheet]);

  const appendToken = (token: string) => {
    setText(prev => (prev && !prev.endsWith(' ') ? `${prev} ${token}` : prev + token));
    inputRef.current?.focus();
  };

  const insertEmoji = (emoji: string) => {
    const el = inputRef.current;
    if (!el) { appendToken(emoji); return; }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => { el.focus(); const pos = start + emoji.length; el.setSelectionRange(pos, pos); });
  };

  /**
   * Bring the row that was just written into the band a reader can actually see, however
   * far up the page they were when they sent it. A sheet owns its scroll, so a number
   * moves it. On a post page the thread runs the length of the document, where a bare
   * `scrollIntoView` drags every ancestor with it, hands the page's own smooth scroll a
   * distance it spends a second or two crossing, and drops the fresh row under the compose
   * bar that floats at the foot of a phone screen. So the distance is measured here against
   * that bar and applied in one frame, with the smooth behaviour switched off for it: an
   * animated window scroll is the one a phone skips or refuses while a keyboard is up, and
   * the instant move is what iOS and Android both honour.
   */
  const reveal = (id: string) => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-comment="${id}"]`);
    if (!box || !row) return;
    const owns = /auto|scroll/.test(getComputedStyle(box).overflowY);
    const edges = box.getBoundingClientRect();
    const bar = dialog.current?.querySelector<HTMLElement>('.comments-compose')?.getBoundingClientRect();
    const head = owns ? edges.top + 8 : 8;
    const foot = owns ? edges.bottom - 8 : Math.min(window.innerHeight, bar?.top ?? window.innerHeight) - 8;
    const rect = row.getBoundingClientRect();
    // A row taller than the band has no position that shows all of it, so it gets its
    // beginning, which is the part that says who wrote it and what they said.
    const delta = rect.height > foot - head || rect.top < head
      ? rect.top - head
      : rect.bottom > foot ? rect.bottom - foot : 0;
    if (!delta) return;
    if (owns) { box.scrollTop += delta; return; }
    const root = document.documentElement;
    const was = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, window.scrollY + delta);
    if (was) root.style.scrollBehavior = was;
    else root.style.removeProperty('scroll-behavior');
  };

  // A send cannot reveal its own row: the list has not been redrawn yet. The id waits
  // here and the move runs on the frame the row exists, which is also the frame the new
  // row has finished changing the height of everything under it.
  useEffect(() => {
    const id = revealId.current;
    if (!id) return;
    revealId.current = null;
    reveal(id);
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !me || sending) return;
    const parentId = replyingTo?.id;
    setSending(true);
    let saved: Comment;
    try {
      saved = await addComment({
        id: uid(),
        pid: postId,
        uid: me.id,
        text: text.trim(),
        ts: Date.now(),
        status: 'live',
        parentId,
        mediaIndex
      });
    } catch (err: any) {
      // Keep the draft in the box; a rejected comment must not silently vanish.
      if (err?.data?.blocked?.length) setBlocked(err.data.blocked);
      showToast(err?.message || 'Could not send your comment.');
      setSending(false);
      return;
    }
    setSending(false);
    setBlocked([]);
    if (serverMode) {
      if (parentId) pushListRow(`replies:${parentId}`, { parent: parentId }, saved.id);
      else pushListRow(`comments:${targetId}`, streamQuery, saved.id);
    }
    if (parentId) {
      setOpenThreads(prev => ({ ...prev, [parentId]: true }));
      setThreadLimit(prev => ({ ...prev, [parentId]: Math.max(prev[parentId] || PAGE, PAGE) }));
    }
    setText('');
    setReplyingTo(null);
    setEmojiOpen(false);
    revealId.current = saved.id;
    inputRef.current?.focus();
  };

  const handleReply = (comment: Comment, name: string, isReply: boolean) => {
    setReplyingTo({ id: isReply ? (comment.parentId || comment.id) : comment.id, name });
    setText(`@${name} `);
    if (!isReply) {
      setOpenThreads(prev => ({ ...prev, [comment.id]: true }));
      setThreadLimit(prev => ({ ...prev, [comment.id]: prev[comment.id] || PAGE }));
    }
    inputRef.current?.focus();
  };

  const getReplies = (commentId: string) =>
    allComments.filter(c => c.parentId === commentId).sort((a, b) => a.ts - b.ts);

  /** How many replies the server says a comment has — cached rows are only some of them. */
  const replyTotal = (comment: Comment) =>
    serverMode ? Math.max(comment.replies ?? 0, getReplies(comment.id).length) : getReplies(comment.id).length;

  const showThread = (commentId: string, open: boolean) => {
    setOpenThreads(prev => ({ ...prev, [commentId]: open }));
    if (!open) return;
    setThreadLimit(prev => ({ ...prev, [commentId]: prev[commentId] || PAGE }));
    if (serverMode) void loadList(`replies:${commentId}`, replyDef, { parent: commentId });
  };

  const moreThread = (commentId: string) => {
    if (serverMode) {
      void loadMoreList(`replies:${commentId}`, replyDef, { parent: commentId });
      setThreadLimit(prev => ({ ...prev, [commentId]: (prev[commentId] || PAGE) + PAGE }));
      return;
    }
    setThreadLimit(prev => ({ ...prev, [commentId]: (prev[commentId] || PAGE) + PAGE }));
  };

  const renderComment = (comment: Comment, isReply = false) => {
    const author = db.users.find(u => u.id === comment.uid);
    if (!author) return null;
    const replies = isReply ? [] : getReplies(comment.id);
    const replyCount = isReply ? 0 : replyTotal(comment);
    const threadOpen = !!openThreads[comment.id];
    const limit = threadLimit[comment.id] || PAGE;
    const shownReplies = replies.slice(0, limit);
    // A reply inherits the flag: an author answering under their own post is
    // still the author, and the server already worked that out per row.
    const isAuthor = comment.isPostAuthor ?? (postAuthorId !== undefined ? comment.uid === postAuthorId : false);
    // A suspended word is a reminder, not a thread to keep working: the sentence is
    // the whole reason it is still on screen, so every control on it answers with
    // the toast instead of the request the server would refuse anyway.
    const suspOff = suspensionLock('comment', comment.status);
    // A word under a suspended post is read-only for the same reason the post is.
    const rowOff = suspOff || heldPost;

    return (
      <div key={comment.id} data-comment={comment.id} className={`comments-row ${isReply ? 'reply' : ''}${suspOff ? ' comment-held' : ''}`}>
        <Link href={`/u/${author.username}`} className="comment-author-avatar" onClick={e => e.stopPropagation()}>
          <Avatar user={author} size={isReply ? 26 : 30} />
        </Link>
        <div className="comments-content">
          <div className="comment-card">
            <NoticeBanner notices={comment.notices}/>
            <div className="comment-bubble">
              <div>
                <Link href={`/u/${author.username}`} className="comment-author" onClick={e => e.stopPropagation()}>
                  <b>{author.name}</b>
                </Link>
                {author.verified && <VerifiedBadge size={13} />}
                {isAuthor && (
                  <span className="comment-author-badge">
                    <span className="comment-author-badge-icon">{IC.edit}</span>
                    {t('author')}
                  </span>
                )}
              </div>
              <p><CommentText text={comment.text} names={mentionNames} /></p>
            </div>
          </div>
          <div className="comment-meta">
            <time>{ago(comment.ts, db.lang)}</time>
            <ReactionButton targetType="comment" targetId={comment.id} small lock={rowOff} />
            <button
              type="button"
              className={`comment-action-btn${rowOff ? ' f-off' : ''}`}
              onPointerDown={e => e.preventDefault()}
              onClick={() => handleReply(comment, author.name, isReply)}
              {...(rowOff ? rowOff.props : {})}
            >
              Reply
            </button>
            {me?.id === comment.uid && (
              <button type="button" className={`delete-comment-btn${suspOff ? ' f-off' : ''}`} onClick={() => deleteComment(comment.id)} {...(suspOff ? suspOff.props : {})}>
                Delete
              </button>
            )}
            {me && me.id !== comment.uid && (
              <div className="post-menu-wrap comment-menu-wrap">
                <button
                  type="button"
                  className={`icon-btn post-menu-btn${suspOff ? ' f-off' : ''}`}
                  aria-label={t('report')}
                  aria-expanded={menu?.id === comment.id}
                  onClick={e => toggleMenu(comment.id, e.currentTarget)}
                  {...(suspOff ? suspOff.props : {})}
                >
                  {IC.dots}
                </button>
              </div>
            )}
          </div>
          {replyCount > 0 && (
            <>
              <button
                type="button"
                className={`view-replies ${threadOpen ? 'open' : ''}`}
                aria-expanded={threadOpen}
                onPointerDown={e => e.preventDefault()}
                onClick={() => showThread(comment.id, !threadOpen)}
              >
                <span className="view-replies-line" />
                {threadOpen ? 'Hide replies' : `View ${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`}
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {threadOpen && (
                <div className="comment-replies">
                  {shownReplies.map(reply => renderComment(reply, true))}
                  {replyCount > shownReplies.length && (
                    <button type="button" className="view-more-replies" onPointerDown={e => e.preventDefault()} onClick={() => moreThread(comment.id)}>
                      View more replies ({Math.max(0, replyCount - shownReplies.length)})
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  const content = (
    <div
      className={`${sheet ? 'comments-sheet' : 'comments-inline'} ${closing ? 'closing' : ''}`}
      ref={dialog}
      role={sheet ? 'dialog' : undefined}
      aria-modal={sheet || undefined}
      aria-label="Comments"
      tabIndex={sheet ? -1 : undefined}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          if (document.querySelector('.reaction-tray')) return;
          e.stopPropagation();
          if (emojiOpen) { setEmojiOpen(false); return; }
          if (replyingTo) { setReplyingTo(null); setText(''); }
          else requestClose();
        }
        if (!sheet || e.key !== 'Tab') return;
        const nodes = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select');
        if (!nodes?.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }}
    >
      {sheet && <div className="comments-grip" />}
      <div className="comments-heading">
        <div className="comments-reactions-row">
          <span className="comment-reactions-display">
            {quickKinds.map(kind => (
              <button
                key={kind}
                type="button"
                className={`comment-reaction-icon ${myPostReaction === kind ? 'on' : ''}`}
                data-kind={kind}
                title={t(kind)}
                aria-label={t(kind)}
                aria-pressed={myPostReaction === kind}
                onPointerDown={e => e.preventDefault()}
                onClick={() => react(targetType, targetId, kind)}
              >
                <ReactionIcon kind={kind} />
              </button>
            ))}
          </span>
          <span className="reactions-count">{reactionsShown > 0 ? reactionsShown : ''}</span>
        </div>
        {sheet && <button type="button" className="icon-btn" aria-label="Close comments" onClick={requestClose}>{IC.x}</button>}
      </div>
      <div className="comments-sort">
        <label>Comments
          <select aria-label="Sort comments" value={sort} onChange={e => setSort(e.target.value)}>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
          </select>
        </label>
        <span>{shownTotal}</span>
      </div>
      <div className="comments-list" ref={list}>
        {serverMode && stream.error ? (
          <div className="comments-empty">
            <h2>{t('listFailed')}</h2>
            <button type="button" className="ghost-btn" onClick={() => void stream.reload()}>{t('retry')}</button>
          </div>
        ) : !topLevelComments.length && serverMode && !stream.loaded ? (
          <div aria-hidden="true">
            {[0, 1, 2].map(i => (
              <div className="comment-skeleton" key={i}>
                <span className="sk-avatar" /><span className="sk-lines"><i /><i /></span>
              </div>
            ))}
          </div>
        ) : (!topLevelComments.length && (!serverMode || stream.loaded)) ? (
          <div className="comments-empty">{IC.msg}<h2>No comments yet</h2><p>Be the first to comment.</p></div>
        ) : null}
        {topLevelComments.slice(0, commentLimit).map(c => renderComment(c))}
        {commentsPending && moreComments && (
          <div className="comment-skeleton" aria-hidden="true">
            <span className="sk-avatar" /><span className="sk-lines"><i /><i /></span>
          </div>
        )}
        {moreComments && <div ref={commentsSentinel} className="feed-sentinel" aria-hidden="true" />}
      </div>
      {heldPost ? (
        <div className="comments-compose comments-held-note">
          {IC.lock}
          <span>{heldPost.msg}</span>
        </div>
      ) : me ? (
        <form className="comments-compose" autoComplete="off" onSubmit={handleSubmit}>
          {sheet && (
            <div className="comments-suggestions" role="group" aria-label="Quick suggestions">
              {quickKinds.map(kind => (
                <button key={kind} type="button" className="suggest-emoji" aria-label={`Insert ${reactionMeta(kind).label} emoji`} onPointerDown={e => e.preventDefault()} onClick={() => insertEmoji(reactionMeta(kind).emoji)}>
                  <span>{reactionMeta(kind).emoji}</span>
                </button>
              ))}
              {SUGGESTIONS.map(s => (
                <button key={s} type="button" className="suggest-chip" onPointerDown={e => e.preventDefault()} onClick={() => appendToken(s)}>{s}</button>
              ))}
            </div>
          )}
          {replyingTo && (
            <div className="reply-banner">
              <span>Replying to <b>{replyingTo.name}</b></span>
              <button type="button" aria-label="Cancel reply" onPointerDown={e => e.preventDefault()} onClick={() => { setReplyingTo(null); setText(''); inputRef.current?.focus(); }}>{IC.x}</button>
            </div>
          )}
          {emojiOpen && (
            <div className="emoji-picker" role="dialog" aria-label="Choose emoji">
              {EMOJIS.map(em => (
                <button key={em} type="button" aria-label={`Insert ${em}`} onPointerDown={e => e.preventDefault()} onClick={() => insertEmoji(em)}>{em}</button>
              ))}
            </div>
          )}
          <div className="compose-row">
            <Avatar user={me} size={30} />
            <div className="compose-field">
              <textarea
                ref={inputRef}
                name="comment"
                rows={1}
                autoComplete="off"
                autoCapitalize="sentences"
                autoCorrect="on"
                enterKeyHint="enter"
                aria-label="Write a comment"
                placeholder={replyingTo ? 'Write a reply…' : `Comment as ${me.name}`}
                maxLength={WORD_CHARS}
                value={text}
                onChange={e => setText(capWords(e.target.value))}
                onKeyDown={e => {
                  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                  // Enter posts, Shift plus Enter writes the next line: the same pair the
                  // chat box answers to, so one rule covers every field a member types in.
                  if (e.shiftKey) return;
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }}
              />
              <BlockedEcho text={text} words={blocked} fieldRef={inputRef} />
            </div>
            <button type="button" className="emoji-btn" aria-label="Emoji" aria-expanded={emojiOpen} onPointerDown={e => e.preventDefault()} onClick={() => { setEmojiOpen(v => !v); inputRef.current?.focus(); }}>{IC.smile}</button>
            <button type="submit" aria-label="Send comment" disabled={!text.trim() || sending} onPointerDown={e => e.preventDefault()}>
              {IC.send}
            </button>
          </div>
        </form>
      ) : (
        <div className="comments-compose">
          {/* Not onClick={closeLayerWithoutBack}: the click event would arrive as
              the layer count, and the counter would stop being a number. */}
          <Link href="/login" onClick={() => closeLayerWithoutBack()}>Sign in to comment</Link>
        </div>
      )}
      {menu && createPortal(
        <div
          className="post-menu comment-menu" role="menu"
          style={{ left: menu.left, top: menu.top, width: MENU_W }}
          onClick={e => e.stopPropagation()}
        >
          <button
            type="button" role="menuitem" className="post-menu-item danger"
            onClick={() => { const id = menu.id; setMenu(null); setReporting(id); }}
          >
            {t('report')}
          </button>
        </div>,
        document.body
      )}
      {reporting && <ReportModal type="comment" targetId={reporting} onClose={() => setReporting(null)} />}
    </div>
  );

  return sheet ? createPortal(
    <div className={`comments-overlay ${closing ? 'closing' : ''}`} onClick={e => { e.stopPropagation(); requestClose(); }}>{content}</div>,
    document.body
  ) : content;
}