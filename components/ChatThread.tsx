'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Avatar from './Avatar';
import { GroupAvatar } from './ConversationRow';
import ReactorsSheet from './ReactorsSheet';
import RoomPeopleSheet, { PeopleSection } from './RoomPeopleSheet';
import VerifiedBadge from './VerifiedBadge';
import ReactionIcon from './ReactionIcon';
import { useApp } from '@/lib/AppContext';
import { api } from '@/lib/api';
import { IC } from '@/lib/icons';
import { ago, capWords, WORD_CHARS, REACTIONS } from '@/lib/utils';
import { useBackClose } from '@/lib/useBackClose';
import { pushListRow, threadFragment, groupThreadListDef, useList } from '@/lib/lists';
import { merge as applyFragment } from '@/lib/store';
import { mapMessage, mapPerson } from '@/lib/dto';
import { Group, Message, User } from '@/lib/types';

// The same faces the comment box offers, so a reply is picked from one list and
// not two that can drift apart.
const EMOJIS = ['😀', '😂', '🥰', '😍', '😎', '🤩', '😢', '😡', '👍', '👏', '🙏', '🔥', '❤️', '💯', '🎉', '✨', '🌸', '🍜', '🏔️', '📸', '🥳', '😴', '🤔', '😅', '😊', '🙌', '👌', '✌️', '💖', '😭', '🤣', '💪', '😇', '🥺', '😤', '🤯', '😋', '😘', '😜', '🤗'];
// The server owns this window; the menu only hides a door that would be refused.
const EDIT_MS = 20 * 60 * 1000;
const MENU_W = 176;
// How far above the newest row a reader may be and still count as "watching the foot".
// Inside this band the thread follows new messages and the keyboard; outside it the
// thread keeps the history they climbed to, which is the whole point of scrolling up.
const FOOT_PIN = 44;

function dayStart(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * A link the thread knows how to draw as a card: a post, a reel, or somebody's
 * advert in the Marketplace. Anything else stays plain text.
 */
type LinkTarget =
  | { kind: 'post'; path: string; postId: string; index: number }
  | { kind: 'listing'; path: string; listingId: string };

function shareTarget(url: string): LinkTarget | null {
  let path = '';
  try { path = new URL(url).pathname; } catch { return null; }
  const post = path.match(/^\/post\/([^/?#]+)/);
  if (post) return { kind: 'post', path, postId: decodeURIComponent(post[1]), index: 0 };
  const reel = path.match(/^\/video\/([^/?#]+)/);
  if (reel) {
    const key = decodeURIComponent(reel[1]);
    const cut = key.lastIndexOf('-');
    const index = cut > 0 ? Number(key.slice(cut + 1)) : 0;
    return { kind: 'post', path, postId: cut > 0 ? key.slice(0, cut) : key, index: Number.isFinite(index) ? index : 0 };
  }
  const offer = path.match(/^\/marketplace\/([^/?#]+)/);
  if (offer) return { kind: 'listing', path, listingId: decodeURIComponent(offer[1]) };
  return null;
}

/** Message text with its links live rather than as coloured plain words. */
function MessageText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <p>
      {parts.map((part, i) => {
        if (!/^https?:\/\//.test(part)) return <span key={i}>{part}</span>;
        const target = shareTarget(part);
        const label = part.replace(/^https?:\/\//, '');
        return target
          ? <Link key={i} className="chat-link" href={target.path}>{label}</Link>
          : <a key={i} className="chat-link" href={part} target="_blank" rel="noopener noreferrer">{label}</a>;
      })}
    </p>
  );
}

/**
 * The card under a shared link. The row is usually already in the cache because the
 * reader was looking at the page the link was copied from; a person who opens the
 * chat cold pulls it by id once, and keeps the plain link if it is gone.
 *
 * `preview` is the same card sitting under the composer before anything is sent. It
 * repeats what the text already says, so it is not announced twice to a screen reader
 * and it is not a link a tapping thumb can follow away mid-sentence.
 */
function ShareCard({ target, preview }: { target: LinkTarget; preview?: boolean }) {
  const { db, loadEntity } = useApp();
  const [asked, setAsked] = useState(false);
  const postId = target.kind === 'post' ? target.postId : '';
  const listingId = target.kind === 'listing' ? target.listingId : '';
  const post = postId ? db.posts.find(p => p.id === postId) : undefined;
  const listing = listingId ? db.listings.find(l => l.id === listingId) : undefined;

  useEffect(() => {
    if (post || listing || asked) return;
    setAsked(true);
    void loadEntity(target.kind, postId || listingId);
  }, [post, listing, asked, target, postId, listingId, loadEntity]);

  if (!post && !listing) return null;
  const media = post ? post.media[target.kind === 'post' ? target.index : 0] || post.media[0] : undefined;
  const shot = listing ? listing.media.find(m => m.type === 'image' && m.src) : undefined;
  const art = listing ? (shot ? shot.src : '') : (media ? media.src || media.gen || '' : '');
  const author = post ? db.users.find(u => u.id === post.uid) : undefined;
  const host = typeof window === 'undefined' ? '' : window.location.host;
  const head = listing ? listing.title : (author ? author.name || author.username : 'Exposing');
  const line = listing ? `NPR ${listing.price.toLocaleString('en-US')}` : (post ? post.text : '');
  const card = (
    <>
      <span className="chat-link-art">
        {art
          ? media?.type === 'video'
            ? <video src={art} muted playsInline preload="metadata" />
            : <img src={art} alt="" loading="lazy" />
          : listing ? IC.store : IC.video}
      </span>
      <span className="chat-link-copy">
        <b>{head}</b>
        <small>{line}</small>
        <em>{host}</em>
      </span>
    </>
  );

  return preview
    ? <span className="chat-link-card draft" aria-hidden="true">{card}</span>
    : <Link href={target.path} className="chat-link-card">{card}</Link>;
}

/**
 * One thread, addressed by the other person or by the room it belongs to. It is
 * the whole chat screen on phones and the right pane of the desktop messenger,
 * and the read receipt, history paging and scroll anchoring have to behave the
 * same in both.
 *
 * A room is the same screen with a crowd at the other end: the words are filed
 * under the room rather than under a pair, every row says who wrote it, and the
 * receipt that tells a sender their message was seen is a two-person thing, so a
 * room's bubble carries none. Replying, editing, retracting and reacting all ride
 * the same rows the pair uses.
 *
 * `seed` is a sentence the reader arrived with — an advert's "Message now"
 * button writes the question so the first thing they do is send it, not invent
 * it. It fills the composer; it never sends anything by itself. `promo` is the
 * campaign that sentence came from, and it is spent on the first message that
 * actually leaves the composer, which is the only thing worth billing an advert
 * for.
 */
export default function ChatThread({
  other, group, seed, promo, reply,
}: { other?: User; group?: Group; seed?: string; promo?: string; reply?: boolean }) {
  const router = useRouter();
  const {
    db, me, t, setDb, markThreadRead, markGroupRead, sendMessage, sendGroupMessage,
    editMessage, deleteMessage, serverMode, featureLock, showToast, react, myReaction, reactionMix,
  } = useApp();
  const chatOff = featureLock('messages');
  const lang = db.lang;
  const [text, setText] = useState(seed || '');
  // Who is writing, filed per hand rather than per thread: a room has more than one
  // keyboard, and one flag could only ever report that *somebody* was thinking.
  const [typing, setTyping] = useState<Record<string, { id: string; username: string }>>({});
  const typers = Object.values(typing);
  const [menu, setMenu] = useState<{ id: string; left: number; top: number; bottom: number } | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [editText, setEditText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // Which row's emoji row was tapped. A chip that is not mine answers with the list
  // of people who cast it rather than a second copy of my own reaction.
  const [reactors, setReactors] = useState<string | null>(null);
  // The crowd's own two numbers: how many of it are at a screen right now, and which
  // of it have passed a given line. Both are asked of the server rather than guessed,
  // because a page cannot see another person's device.
  const [crowd, setCrowd] = useState<{ online: User[]; total: number } | null>(null);
  const [sheet, setSheet] = useState<{ title: string; sections: PeopleSection[] } | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const anchor = useRef<number | null>(null);
  const swipe = useRef<{ id: string; x: number; y: number; row: HTMLElement } | null>(null);

  useEffect(() => {
    if (!seed) return;
    setText(seed);
    // Arriving here is a request to write, so the keyboard is wanted — the page under
    // it is not. preventScroll keeps the thread where the reader left it.
    inputRef.current?.focus({ preventScroll: true });
  }, [seed]);

  useEffect(() => {
    // A card's Reply button has nowhere to type, so it brings the reader here and
    // takes the field instead. The thread is not scrolled: the keyboard's own band
    // already sizes it, and moving the page under it is the jump that was fixed.
    if (!reply) return;
    inputRef.current?.focus({ preventScroll: true });
  }, [reply]);

  // The field grows with the draft the way the comment box does, so a second line is
  // written instead of pushed sideways. It stops short of a quarter of the screen: past
  // that the thread underneath is too thin to read while typing, and the words scroll.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  const meId = me?.id;
  const isRoom = !!group;
  const roomId = group?.id || '';
  const otherId = other?.id || '';
  const handle = other?.username || '';
  // What the thread is filed under on every wire and in every list: the person's
  // id, or the room's own key with a `g` in front so a room numbered 7 is never
  // read as member 7.
  const peer = isRoom ? `g${roomId}` : otherId;
  /** The name a row of this thread is signed with, and the face it wears. */
  const faceOf = (m: Message): User => {
    const known = db.users.find(u => u.id === m.from);
    if (known) return known;
    return { id: m.from, username: m.from, name: m.senderName || t('groupUntitled') } as User;
  };
  const nameOf = (m: Message): string =>
    m.from === meId ? t('you') : (m.senderName || (isRoom ? faceOf(m).name : other?.name) || '');
  /** The face of somebody who is writing right now, from whichever half of their
   *  identity the wire carried. A pair's stream has only ever named the peer. */
  const typerFace = (row: { id: string; username: string }): User => {
    if (!row.id && !row.username) return { id: '', username: '', name: '' } as User;
    const known = db.users.find(u => (row.id && u.id === row.id) || (row.username && u.username === row.username));
    if (known) return known;
    if (!isRoom && other && (other.id === row.id || other.username === row.username)) return other;
    return { id: row.id, username: row.username, name: row.username } as User;
  };
  const memberCount = group?.count || group?.members?.length || (group?.faces?.length || 0);

  /**
   * Who of this room is standing at a screen. The answer goes stale in about a
   * minute, so the header re-asks it on the beat the badge already runs on and
   * stops asking the moment the tab is put away: a page nobody is looking at has
   * no reader to report, and counting it would keep a walking person online.
   */
  useEffect(() => {
    if (!serverMode || !isRoom || !roomId) return;
    let live = true;
    const ask = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void api.get<any>(`/api/messages/groups/${roomId}/presence/`)
        .then(row => {
          if (!live) return;
          setCrowd({
            online: Array.isArray(row.members) ? row.members.map(mapPerson) : [],
            total: Number(row.count) || 0,
          });
        })
        .catch(() => {});
    };
    ask();
    const timer = setInterval(ask, 30000);
    return () => { live = false; clearInterval(timer); };
  }, [serverMode, isRoom, roomId]);

  const onlineCount = crowd ? crowd.online.length : (group?.online ?? 0);
  const totalMembers = crowd?.total || memberCount;

  const openOnline = () => {
    setSheet({
      title: t('onlinePeople'),
      sections: [{ label: t('onlineNow'), people: crowd?.online || [], empty: t('nobodyOnline'), dot: true }],
    });
  };

  /**
   * Who has read this line and who has not. The server cuts the crowd at the mark
   * each member left when they last had the room in front of them, so the second
   * list is a fact about those marks rather than a guess from silence.
   */
  const openReads = async (m: Message) => {
    try {
      const row = await api.get<any>(`/api/messages/groups/${roomId}/reads/?message=${encodeURIComponent(m.id)}`);
      setSheet({
        title: t('messageReadBy'),
        sections: [
          { label: t('readAlready'), people: Array.isArray(row.read) ? row.read.map(mapPerson) : [], empty: t('nobodyReadYet') },
          { label: t('notReadYet'), people: Array.isArray(row.not_read) ? row.not_read.map(mapPerson) : [], empty: t('everybodyRead') },
        ],
      });
    } catch {
      showToast(t('readsFailed'));
    }
  };

  // Server pages land in the cache; the thread itself is always the rows in time
  // order, so a message typed a second ago sits where it sent.
  const def = isRoom
    ? groupThreadListDef(meId || '', roomId)
    : { path: `/messages/${handle}/`, frag: threadFragment(meId || '', otherId) };
  const stream = useList(
    `thread:${peer}`,
    def,
    undefined,
    serverMode && !!me && !!peer,
  );

  const thread = useMemo<Message[]>(() => {
    if (!meId || !peer) return [];
    const rows = isRoom
      ? db.messages.filter(m => m.room === roomId)
      : db.messages.filter(m => (m.from === meId && m.to === otherId) || (m.from === otherId && m.to === meId));
    return rows.sort((a, b) => a.ts - b.ts);
  }, [db.messages, meId, isRoom, roomId, otherId, peer]);

  // Opening the thread is the read receipt — for every message in it, not just
  // the page this screen loaded, so the server decides what the receipt covers.
  // Keyed on the handle, never on the `other` object: marking read refreshes
  // the inbox, the inbox rebuilds every person card in the cache, and a new
  // object for the same person would fire this effect again forever.
  const otherName = handle;
  useEffect(() => {
    if (!meId || !peer) return;
    if (isRoom) void markGroupRead(roomId);
    else void markThreadRead(otherName);
  }, [meId, peer, isRoom, roomId, otherName, markThreadRead, markGroupRead]);

  // Receipts and replies arrive while the thread sits open. The poll is the last
  // of the three wires and runs only while neither live one is holding the
  // thread, so a quiet conversation costs a page now and then, not a tick.
  const reloadRef = useRef(stream.reload);
  reloadRef.current = stream.reload;
  const wires = useRef({ stream: false, socket: false });
  useEffect(() => {
    if (!serverMode || !meId) return;
    const id = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (wires.current.stream || wires.current.socket) return;
      void reloadRef.current();
    }, 5000);
    return () => clearInterval(id);
  }, [serverMode, meId]);

  // Three frames, one shape, two wires: whatever arrives lands the same way no
  // matter which transport carried it, because both are trusted and neither alone.
  const markReadRef = useRef(markThreadRead);
  markReadRef.current = markThreadRead;
  const markRoomReadRef = useRef(markGroupRead);
  markRoomReadRef.current = markGroupRead;
  // One fade per hand: a member who stopped typing two minutes ago is not still
  // thinking, and a single shared timer would keep the whole row lit for the last
  // person who touched a key.
  const typingFade = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const sink = useRef({
    message: (_row: any) => {},
    receipt: (_state: 'delivered' | 'read') => {},
    typing: (_row: any) => {},
    reaction: (_frame: any) => {},
  });

  sink.current.message = (row: any) => {
    if (!meId || !peer) return;
    const mapped = mapMessage(row, meId, otherId, isRoom ? roomId : undefined);
    setDb(prev => applyFragment(prev, { messages: [mapped] }));
    pushListRow(`thread:${peer}`, undefined, mapped.id);
    // The inbox holds a row for anybody the thread has a message for — including
    // the person written to for the first time a second ago, whose conversation
    // did not exist when the column was read.
    pushListRow('inbox', undefined, peer);
    // The thread is open, so an incoming row is read as it lands.
    // force is required: dbRef still holds the pre-message db here.
    if (mapped.from !== meId) {
      if (isRoom) void markRoomReadRef.current(roomId, { force: true });
      else void markReadRef.current(otherName, { force: true });
    }
  };

  sink.current.receipt = state => {
    // A room answers with no receipt: one stamp on a row cannot speak for the
    // dozen people who may have seen it, so the server never sends one.
    if (isRoom) return;
    const rank = { sent: 0, delivered: 1, read: 2 };
    setDb(prev => ({
      ...prev,
      messages: prev.messages.map(m => {
        if (!meId || m.from !== meId || m.to !== otherId) return m;
        const now = rank[m.status || (m.read ? 'read' : 'sent')];
        if (rank[state] <= now) return m;
        return { ...m, status: state, read: state === 'read' ? true : m.read };
      }),
    }));
  };

  sink.current.typing = (row: any) => {
    const username = String(row?.by ?? '');
    const id = String(row?.id ?? '');
    // The id is what a room's crowd needs and the handle what a pair has always
    // carried, so either one files the beat and neither one is demanded.
    const key = id || username;
    if (!key || key === meId) return;
    setTyping(prev => ({ ...prev, [key]: { id, username } }));
    if (typingFade.current[key]) clearTimeout(typingFade.current[key]);
    typingFade.current[key] = setTimeout(() => {
      delete typingFade.current[key];
      setTyping(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 3000);
  };

  /**
   * An emoji cast on a row of this thread. The frame carries the whole mix rather
   * than the change, so the seat that cast it, a second tab of the same person and
   * the peer all land on the server's number whatever order their frames arrive in.
   * Nobody's own chip is touched here: only the seat that cast an emoji may take it
   * back, and that seat already moved its own answer the moment it was tapped.
   */
  sink.current.reaction = (frame: any) => {
    const id = String(frame?.message ?? '');
    if (!id) return;
    const kinds = (frame.kinds || {}) as Record<string, number>;
    setDb(prev => {
      const row = prev.messages.find(m => m.id === id);
      if (!row) return prev;
      return applyFragment(prev, { messages: [{ ...row, reactionKinds: kinds }] });
    });
  };

  // The event stream is the wire every proxy carries: the same first-party
  // request as the rest of the API, one row a second after it is written.
  useEffect(() => {
    if (!serverMode || !meId || !peer) return;
    let es: EventSource | null = null;
    let stopped = false;
    let again: ReturnType<typeof setTimeout> | null = null;
    let delay = 2000;
    // Kept across a drop: the server resumes the thread from this row, so a
    // stream that blinked for two seconds does not skip the message in between.
    let lastId = '';

    const open = () => {
      if (stopped || es || document.visibilityState !== 'visible') return;
      // A room has no handle to hold the door by, so its line is addressed by the
      // row itself. Everything else about the wire is the same.
      const door = isRoom ? `/api/messages/groups/${roomId}/stream/` : `/api/messages/${handle}/stream/`;
      es = new EventSource(`${door}${lastId ? `?last_event_id=${encodeURIComponent(lastId)}` : ''}`);
      const source = es;
      source.addEventListener('open', () => {
        delay = 2000;
        wires.current.stream = true;
      });
      source.addEventListener('chat', ev => {
        const event = ev as MessageEvent;
        if (event.lastEventId) lastId = event.lastEventId;
        try { sink.current.message(JSON.parse(event.data).message); } catch { /* a frame that is not a row is not a message */ }
      });
      source.addEventListener('receipt', ev => {
        try { sink.current.receipt(JSON.parse((ev as MessageEvent).data).state); } catch { /* ignore */ }
      });
      source.addEventListener('typing', ev => {
        try { sink.current.typing(JSON.parse((ev as MessageEvent).data)); } catch { /* ignore */ }
      });
      source.addEventListener('reaction', ev => {
        try { sink.current.reaction(JSON.parse((ev as MessageEvent).data)); } catch { /* a frame that is not a mix is not a reaction */ }
      });
      source.addEventListener('error', () => {
        if (es !== source) return;
        source.close();
        es = null;
        wires.current.stream = false;
        if (stopped) return;
        again = setTimeout(open, delay);
        delay = Math.min(delay * 2, 30000);
      });
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (es) { es.close(); es = null; }
        wires.current.stream = false;
      } else {
        open();
      }
    };

    open();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      if (again) clearTimeout(again);
      if (es) es.close();
      wires.current.stream = false;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [serverMode, meId, peer, isRoom, roomId, handle]);

  // The socket is the faster wire where a proxy carries the upgrade. Three
  // handshakes that never complete is a hop that will never make one, so it stops
  // trying rather than filling the server log all day — the stream has the thread.
  // A room keeps to the stream: its frames are one doorbell per member, and the
  // pair's socket is addressed by two names and cannot carry a crowd.
  const wsRef = useRef<WebSocket | null>(null);
  const typingSent = useRef(0);
  useEffect(() => {
    if (!serverMode || !meId || !otherId || isRoom) return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let attempts = 0;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let lastSeen = Date.now();

    const connect = () => {
      if (stopped || socket) return;
      const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws/chat/${handle}/`);
      socket = ws;
      wsRef.current = ws;
      ws.onopen = () => {
        attempts = 0;
        lastSeen = Date.now();
        wires.current.socket = true;
      };
      ws.onmessage = ev => {
        lastSeen = Date.now();
        let data: any;
        try { data = JSON.parse(ev.data); } catch { return; }
        if (data.kind === 'message') sink.current.message(data.message);
        else if (data.kind === 'typing') sink.current.typing(data);
        else if (data.kind === 'read') sink.current.receipt('read');
        else if (data.kind === 'reaction') sink.current.reaction(data);
      };
      ws.onclose = () => {
        wires.current.socket = false;
        if (stopped) return;
        if (socket === ws) { socket = null; wsRef.current = null; }
        attempts += 1;
        if (attempts >= 3) return;
        reconnect = setTimeout(connect, Math.min(1000 * 2 ** attempts, 15000));
      };
    };

    // A ping keeps the proxies from idling the socket out; the watchdog cuts
    // off a peer that stopped answering, and onclose walks the backoff.
    heartbeat = setInterval(() => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: 'ping' }));
      if (Date.now() - lastSeen > 45000) socket.close();
    }, 25000);

    connect();
    return () => {
      stopped = true;
      wires.current.socket = false;
      if (reconnect) clearTimeout(reconnect);
      if (heartbeat) clearInterval(heartbeat);
      if (socket) { socket.onclose = null; socket.close(); }
      wsRef.current = null;
    };
  }, [serverMode, meId, otherId, handle]);

  useEffect(() => () => {
    for (const key of Object.keys(typingFade.current)) clearTimeout(typingFade.current[key]);
    typingFade.current = {};
    holdOff();
  }, []);

  // A draft that names a post, a reel or somebody's advert previews the card the sent
  // message will carry, so the reader sees what the seller is about to be handed.
  const draftLink = text.match(/https?:\/\/[^\s]+/);
  const draft = draftLink ? shareTarget(draftLink[0]) : null;
  const hasDraft = !!draft;

  // The thread is held by the distance between the reader and its foot, not by the row
  // that happens to be newest. Three things move that foot and none of them is a new
  // message: the column getting shorter when the keyboard rises, the reply bar appears
  // or the composer grows a line; a row that lengthens after it landed, which is a
  // shared card's picture finally arriving; and a page re-read that fills the thread
  // underneath a foot it had no rows for. Each one leaves the newest message sitting
  // above the visible band with the reader asked to scroll down to find it. So the box,
  // the newest row and the list are all watched, and every change is answered by putting
  // the foot back where it was. A reader who climbed up into the history is outside
  // FOOT_PIN and is left exactly where they are.
  const newest = thread.length ? thread[thread.length - 1].id : '';
  const foot = useRef(0);
  const otherSeen = useRef('');
  const watch = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    const note = () => {
      foot.current = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    };
    const hold = () => {
      if (foot.current <= FOOT_PIN) el.scrollTop = el.scrollHeight;
      else el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - foot.current);
      note();
    };
    const seen = new ResizeObserver(hold);
    seen.observe(el);
    watch.current = seen;
    el.addEventListener('scroll', note, { passive: true });
    return () => {
      el.removeEventListener('scroll', note);
      seen.disconnect();
      watch.current = null;
    };
  }, []);

  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    // Opening a different inbox is a fresh foot, whatever the last one was left at.
    if (otherSeen.current !== peer) {
      otherSeen.current = peer;
      foot.current = 0;
    }
    if (foot.current <= FOOT_PIN) {
      el.scrollTop = el.scrollHeight;
      foot.current = 0;
    } else {
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - foot.current);
    }
  }, [newest, thread.length, peer, hasDraft]);

  // The same watcher, pointed at the bottom row instead of the column: whatever the
  // newest message grows into after it is on screen moves the foot with it.
  useEffect(() => {
    const seen = watch.current;
    const tail = threadRef.current?.lastElementChild;
    if (!seen || !tail) return;
    seen.observe(tail);
    return () => { seen.unobserve(tail); };
  }, [newest, thread.length]);

  const loadOlder = async () => {
    const el = threadRef.current;
    anchor.current = el ? el.scrollHeight - el.scrollTop : null;
    await stream.loadMore();
    if (anchor.current !== null) {
      const node = threadRef.current;
      if (node) node.scrollTop = node.scrollHeight - anchor.current;
      anchor.current = null;
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!me || !text.trim()) return;
    if (chatOff) { showToast(chatOff.msg); return; }
    if (isRoom) void sendGroupMessage(roomId, text, replyTo?.id);
    else void sendMessage(otherId, text, promo, replyTo?.id);
    setText('');
    setReplyTo(null);
    // Sending is the one moment the reader's own place in the history stops mattering:
    // whatever they had scrolled up to, the message they just wrote is the thing they
    // want to see, so the foot is taken back and held there. The row itself lands a
    // frame later and the watcher above carries it, which is why this runs on the
    // thread's own scroller rather than asking the page to move.
    foot.current = 0;
    const box = threadRef.current;
    if (box) box.scrollTop = box.scrollHeight;
    // Usually the field never lost focus and this asks for nothing. When it did, the
    // thread is already sized to the space above the keyboard, so the browser's own
    // "bring it into view" has no distance to travel and is refused outright.
    if (document.activeElement !== inputRef.current) inputRef.current?.focus({ preventScroll: true });
  };

  /**
   * The bubble's own menu, portaled onto the body. Inside the thread's scroller a
   * menu hung below its row and lengthened the list it sat in, so it is measured
   * against the viewport instead. The mark's own numbers are kept and the menu is
   * placed once it exists: reserving the tallest it could ever be made a two-row
   * menu think it had no room, flip upward, and land it on the header of a thread
   * that had plenty of space underneath its bubble.
   */
  // The mark the menu hangs from, its node, and whether the field was being typed in.
  // A menu that forgets its mark cannot follow it, and a phone's keypad going down is
  // a resize — so a menu measured once died on the way to the emoji it opened with.
  const menuMark = useRef<HTMLElement | null>(null);
  const menuBox = useRef<HTMLDivElement | null>(null);
  const wasWriting = useRef(false);
  const openMenu = (row: Message, button: HTMLElement) => {
    if (menu?.id === row.id) { setMenu(null); return; }
    const rect = button.getBoundingClientRect();
    menuMark.current = button;
    // Whether the compose field held the seat when the press began. Picking an emoji
    // hands it back in the same gesture, which is the only moment a phone will take.
    wasWriting.current = document.activeElement === inputRef.current;
    setMenu({ id: row.id, left: rect.left, top: rect.top, bottom: rect.bottom });
  };

  // A thumb's hold on a bubble raises the same menu its chevron does. The mark is a
  // 28x16 patch above the words, which is an easy target on a desktop and a hard one
  // on a phone, and the hold is the gesture a reader already knows from the feed.
  // Touch only: a mouse that comes to rest on a bubble is somebody choosing text.
  const hold = useRef<{ at: ReturnType<typeof setTimeout> | null; x: number; y: number }>({ at: null, x: 0, y: 0 });
  const holdOff = () => { if (hold.current.at) clearTimeout(hold.current.at); hold.current.at = null; };
  const holdStart = (row: Message, node: HTMLElement, event: React.PointerEvent) => {
    if (event.pointerType === 'mouse' || event.button !== 0) return;
    holdOff();
    if (row.deleted) return;
    // Read before anything can move the seat: the hold is asked for while the field is
    // still being typed in, and a blur that follows would hide that from the menu.
    wasWriting.current = document.activeElement === inputRef.current;
    // The hold belongs to the message, so it stays off the focus. A press that takes
    // the seat from the compose field puts the keypad down, and the keys going down
    // move every bubble in the thread — including the one under the thumb. A tap that
    // began on a link or a card is left to that control, which answers for itself.
    if (!(event.target as HTMLElement).closest('a, button')) event.preventDefault();
    hold.current = {
      at: setTimeout(() => {
        hold.current.at = null;
        // The hold became the menu, so the drag it grew out of is over. Left alive,
        // its release would answer with a reply under a menu that just opened.
        clearSwipe();
        openMenu(row, node);
      }, 400),
      x: event.clientX,
      y: event.clientY,
    };
  };
  // A thumb that drifts is scrolling or swiping rather than holding, which is how the
  // post card's own trigger reads the same travel.
  const holdMove = (event: React.PointerEvent) => {
    if (!hold.current.at) return;
    // The same tolerance the post card's hold needs: a thumb rests on a bubble it means
    // to hold while it drifts a centimetre, and a mouse that travels is aiming elsewhere.
    const give = event.pointerType === 'mouse' ? 10 : 26;
    if (Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > give) holdOff();
  };
  // Android's long press ends in the browser's own menu, offering to copy words the
  // reader was holding to react to. On a coarse pointer the bubble's hold owns that
  // moment; a desktop right-click keeps the browser's answer.
  const holdCallout = (event: React.MouseEvent) => {
    if (window.matchMedia('(pointer: coarse)').matches) event.preventDefault();
  };

  /**
   * The menu's place, read off its mark as the mark stands now rather than as it was
   * when the press began, which is what lets the menu ride the thread instead of
   * being left behind by it. False is the menu's way of saying its mark has no room
   * left in the page, and a menu with nothing to hang from is a menu to let go of.
   */
  const positionMenu = () => {
    const node = menuBox.current;
    const mark = menuMark.current;
    if (!node || !mark) return false;
    const rect = mark.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > window.innerHeight) return false;
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    node.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    const below = rect.bottom + 6;
    node.style.top = `${
      below + height <= window.innerHeight - 8
        ? below
        : Math.max(8, Math.min(rect.top - height - 6, window.innerHeight - height - 8))
    }px`;
    return true;
  };

  // Called while the portal is being committed, so the first painted frame already
  // carries the position the menu's real height was worked out from.
  const placeMenu = (node: HTMLDivElement | null) => {
    if (!node) { menuBox.current = null; return; }
    menuBox.current = node;
    positionMenu();
  };

  const startReply = (row: Message) => {
    // A retracted row has nothing left to answer, and a chip that reads
    // "deleted" above a half-written sentence is a dead end, not a draft.
    if (row.deleted) return;
    setReplyTo(row);
    inputRef.current?.focus({ preventScroll: true });
  };

  const copyMessage = async (row: Message) => {
    try {
      await navigator.clipboard.writeText(row.text);
      showToast(t('messageCopied'));
    } catch {
      // A browser that refuses the clipboard still hands over the words.
      showToast(row.text);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const row = editing;
    if (!row) return;
    const body = editText.trim();
    // Nothing written unless the tick carried a real change: closing a dialog
    // that was opened by mistake must not mark a message edited.
    if (!body || body === row.text) { setEditing(null); return; }
    if (await editMessage(row.id, body)) setEditing(null);
  };

  const retractMessage = async (row: Message) => {
    if (await deleteMessage(row.id)) showToast(t('messageDeletedToast'));
  };

  const insertEmoji = (em: string) => {
    const el = inputRef.current;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? from;
    setText(text.slice(0, from) + em + text.slice(to));
    // iOS will not raise the keyboard for a focus that arrives after the tap is over, so
    // the field is held here, in the same gesture, before the browser has a chance to
    // carry it away to the button. A frame later the caret is put back where the words
    // ended up, once the new draft is drawn: keeping the focus is what stops the keys
    // going down and coming back, and the caret can wait.
    el?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (!el) return;
      el.setSelectionRange(from + em.length, from + em.length);
    });
  };

  const closeEdit = () => setEditing(null);
  useBackClose(!!editing, closeEdit);

  useEffect(() => {
    if (!editing) return;
    const el = editRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);

  useEffect(() => {
    if (!menu) return;
    const away = (event: PointerEvent) => {
      if ((event.target as HTMLElement).closest('.chat-menu')) return;
      setMenu(null);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    // A phone's keypad is a resize as far as the page can tell: it takes the height
    // away and hands it back while the bubble under the thumb has not moved an inch.
    // A menu that fell over there was never reachable from the words it opened on, so
    // it follows its mark instead. A width change is the device turning round, and
    // then the thread really has been laid out again somewhere else.
    let width = window.innerWidth;
    const moved = () => { if (!positionMenu()) setMenu(null); };
    const turned = () => {
      if (window.innerWidth === width) { moved(); return; }
      width = window.innerWidth;
      setMenu(null);
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', turned);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', turned);
    };
  }, [menu]);

  useEffect(() => {
    if (!emojiOpen) return;
    const away = (event: PointerEvent) => {
      const node = event.target as HTMLElement;
      if (node.closest('.emoji-picker') || node.closest('.emoji-btn')) return;
      setEmojiOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setEmojiOpen(false); };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
    };
  }, [emojiOpen]);

  // A swipe is the thumb's shortcut for the menu's Reply, so it fires on touch only:
  // a mouse drag across a bubble is somebody selecting text. Both ends are caught on
  // the thread rather than on the bubble, because a swipe slight enough to be worth
  // doing still walks off a short message, and an end that lands on the padding
  // underneath would otherwise be an end nobody heard.
  //
  // While the drag is alive the row rides under the thumb and a reply mark fades into
  // the space it opens, so the reader knows which message they are about to answer
  // before they let go. A drag that turns vertical gives the gesture up at once: a
  // scroll must not shove a message sideways on its way past.
  const clearSwipe = () => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    start.row.classList.remove('swiping');
    start.row.style.removeProperty('--swipe-x');
    start.row.style.removeProperty('--swipe-o');
  };

  const swipeStart = (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse') { clearSwipe(); return; }
    const bubble = (event.target as HTMLElement).closest<HTMLElement>('.chat-bubble');
    const row = bubble?.closest<HTMLElement>('.chat-bubble-row');
    swipe.current = bubble && row ? { id: bubble.dataset.msg || '', x: event.clientX, y: event.clientY, row } : null;
  };

  const swipeMove = (event: React.PointerEvent) => {
    const start = swipe.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dy) > Math.abs(dx) + 8) { clearSwipe(); return; }
    const shift = Math.max(-40, Math.min(40, dx));
    start.row.classList.add('swiping');
    start.row.style.setProperty('--swipe-x', `${shift}px`);
    start.row.style.setProperty('--swipe-o', String(Math.min(1, Math.abs(shift) / 24)));
  };

  const swipeEnd = (event: React.PointerEvent) => {
    const start = swipe.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    clearSwipe();
    // A thumb's width replies, which is the whole point of the gesture. What has to
    // stay out of the way is a scroll, so the drag is judged sideways against itself
    // rather than against a fixed budget on each axis.
    if (Math.abs(dx) < 28 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;
    const row = thread.find(m => m.id === start.id);
    if (row) startReply(row);
  };

  // Typing is a tell, not a telegraph: at most one frame every two seconds, and
  // only down a wire that is already answering. A dead socket gets no POST — the
  // request would only be a second thing failing while the thread is quiet.
  const noteTyping = () => {
    if (Date.now() - typingSent.current < 2000) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      typingSent.current = Date.now();
      ws.send(JSON.stringify({ type: 'typing' }));
      return;
    }
    if (!wires.current.stream) return;
    typingSent.current = Date.now();
    void api.post(isRoom ? `/api/messages/groups/${roomId}/typing/` : `/api/messages/${handle}/typing/`, {}).catch(() => {});
  };

  const todayStart = dayStart(Date.now());
  let lastDay = 0;
  // The skeleton is only for a thread with nothing cached yet; a poll reload
  // passes through loaded=false and must not blank a thread already on screen.
  const opening = serverMode && !stream.loaded && thread.length === 0;

  return (
    <div className="chat-view">
      <header className="detail-header chat-header">
        <button type="button" className="icon-btn chat-back" aria-label={t('back')} onClick={() => router.push('/messages')}>{IC.back}</button>
        {/* The name is the door to the room: who is inside and who runs it lives on
            its own page, and for a pair the same tap goes to the profile. The line
            under it is a door of its own, and it opens on the faces rather than the
            number, because a count that cannot be named is a count nobody trusts. */}
        <span className="chat-header-id">
          {isRoom ? <GroupAvatar group={group!} size={38} /> : <Avatar user={other!} size={38} />}
          <span className="chat-header-copy">
            <button
              type="button"
              className="chat-header-name"
              onClick={() => router.push(isRoom ? `/messages/g/${roomId}/info` : `/u/${handle}`)}
            >
              {isRoom ? group!.name : other!.name}{!isRoom && other!.verified && <VerifiedBadge />}
            </button>
            {isRoom ? (
              <button type="button" className="chat-header-count" onClick={() => void openOnline()}>
                {t('groupOnlineOf', { online: onlineCount, total: totalMembers })}
              </button>
            ) : (
              <span>@{handle}</span>
            )}
          </span>
        </span>
        <span className="detail-header-spacer" />
      </header>

      <div
        className="chat-thread"
        ref={threadRef}
        onPointerDown={swipeStart}
        onPointerMove={swipeMove}
        onPointerUp={swipeEnd}
        onPointerCancel={clearSwipe}
      >
        {serverMode && (
          <div className="chat-older">
            {stream.error
              ? <button type="button" className="chat-older-btn" onClick={() => void stream.reload()}>{t('retry')}</button>
              : stream.hasMore && !opening
                ? <button type="button" className="chat-older-btn" disabled={stream.loading} onClick={loadOlder}>↑ {t('loadMore')}</button>
                : null}
          </div>
        )}
        {opening ? (
          <div className="chat-skeleton" aria-hidden="true">
            <span className="sk-lines"><i /><i /></span>
            <span className="sk-lines right"><i /></span>
            <span className="sk-lines"><i /><i /></span>
          </div>
        ) : thread.length === 0 ? (
          <div className="chat-intro">
            {isRoom ? <GroupAvatar group={group!} size={76} /> : <Avatar user={other!} size={76} />}
            <b>{isRoom ? group!.name : other!.name}{!isRoom && other!.verified && <VerifiedBadge />}</b>
            <span>{isRoom ? t('groupMembersN', { n: memberCount }) : `@${handle}`}</span>
            {isRoom ? (
              <p className="chat-intro-note">{t('groupEmpty')}</p>
            ) : (
              <button type="button" className="chat-wave" onClick={() => sendMessage(otherId, '👋', promo)}>
                <span aria-hidden>👋</span>{t('sayHi')}
              </button>
            )}
          </div>
        ) : thread.map(m => {
          const day = dayStart(m.ts);
          const separator = day !== lastDay;
          lastDay = day;
          const mine = m.from === me?.id;
          // Rows without a server status (seeded or pre-upgrade) read off `read`.
          const receipt = mine ? m.status || (m.read ? 'read' : 'delivered') : null;
          const linked = m.deleted ? null : m.text.match(/https?:\/\/[^\s]+/);
          const shared = linked ? shareTarget(linked[0]) : null;
          // A retracted row keeps no emoji: the mix the server hands back for it is
          // empty, and nothing the reader holds should offer to answer a bubble that
          // has no words left under it.
          const mix = m.deleted ? [] : reactionMix('message', m.id);
          const held = m.deleted ? null : myReaction('message', m.id);
          // One emoji answers a line. More than one is a crowd, and a row that grew
          // with every face in it pushed the words apart. The head of the row is the
          // emoji the most people cast, the reader's own always stays beside it so the
          // mark they made survives the fold, and whatever is left counts itself.
          // Only a room folds: a pair has no sheet of names to open, so a folded face
          // there would be a face nobody could get back.
          const head = mix[0];
          const mineFace = held ? mix.find(r => r.kind === held) : undefined;
          const shown = isRoom && mix.length > 1 && head
            ? (mineFace && mineFace.kind !== head.kind ? [head, mineFace] : [head])
            : mix;
          const folded = mix.length - shown.length;
          return (
            <div key={m.id} className="chat-turn">
              {separator && (
                <div className="chat-day">
                  {day === todayStart
                    ? t('today')
                    : new Date(day).toLocaleDateString(lang === 'ne' ? 'ne-NP' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                </div>
              )}
              <div className={`chat-bubble-row ${mine ? 'mine' : 'theirs'}`}>
                {!mine && <Avatar user={isRoom ? faceOf(m) : other!} size={28} />}
                <div className={`chat-turn-side ${mine ? 'mine' : 'theirs'}`}>
                  {!m.deleted && (
                    <button
                      type="button"
                      className="chat-bubble-menu"
                      aria-label={t('messageOptions')}
                      // The field keeps the seat it already holds: a tap that moved focus
                      // away would put the keyboard away, and the reader would have to
                      // raise it again after picking what to do with the message.
                      onPointerDown={e => e.preventDefault()}
                      onClick={e => openMenu(m, e.currentTarget)}
                    >{IC.chev}</button>
                  )}
                  {/* In a crowd the words alone do not say who wrote them, so the card
                      carries its own signature, inside it and smaller than the sentence. */}
                  <div
                    className={`chat-bubble ${mine ? 'mine' : 'theirs'}`}
                    data-msg={m.id}
                    onPointerDown={e => holdStart(m, e.currentTarget, e)}
                    onPointerMove={holdMove}
                    onPointerUp={holdOff}
                    onPointerCancel={holdOff}
                    onPointerLeave={holdOff}
                    onContextMenu={holdCallout}
                  >
                    {isRoom && !mine && <b className="chat-sender">{nameOf(m)}</b>}
                    {m.reply && (
                      <span className="chat-quote">
                        <b>{m.reply.from === me?.id ? t('you') : m.reply.name}</b>
                        <small>{m.reply.deleted ? t('messageDeleted') : m.reply.text}</small>
                      </span>
                    )}
                    {m.deleted
                      ? <p className="chat-retracted">{t('messageDeleted')}</p>
                      : <MessageText text={m.text} />}
                    {shared && <ShareCard target={shared} />}
                    <span className="chat-meta">
                      {!!m.edited && <em className="chat-edited">{t('edited')}</em>}
                      {ago(m.ts, lang)}
                      {receipt && (isRoom
                        ? (
                          <button
                            type="button"
                            className={`chat-receipt ${receipt} who`}
                            // The tick is the only mark a sender has that a crowd saw
                            // the line, so it answers with the crowd's names.
                            onPointerDown={e => e.preventDefault()}
                            onClick={() => void openReads(m)}
                            aria-label={t('whoRead')}
                          >{receipt === 'sent' ? '✓' : '✓✓'}</button>
                        )
                        : <span className={`chat-receipt ${receipt}`}>{receipt === 'sent' ? '✓' : '✓✓'}</span>)}
                    </span>
                  </div>
                  {mix.length > 0 && (
                    <span className="chat-reactions">
                      {shown.map(r => {
                        const own = held === r.kind;
                        return (
                          <button
                            key={r.kind}
                            type="button"
                            className={`chat-reaction${own ? ' own' : ''}${!own && isRoom ? ' who' : ''}`}
                            // Only the seat that cast an emoji may take it back, so a
                            // stranger's chip shows the answer and asks for nothing. In a
                            // room it is not dead: it opens who cast it.
                            disabled={!own && !isRoom}
                            aria-label={t(r.kind)}
                            aria-pressed={own}
                            onPointerDown={e => { if (own) e.preventDefault(); }}
                            onClick={() => {
                              if (own) react('message', m.id, r.kind);
                              else if (isRoom) setReactors(m.id);
                            }}
                          >
                            <ReactionIcon kind={r.kind} />
                            {r.n > 1 && <small>{r.n}</small>}
                          </button>
                        );
                      })}
                      {folded > 0 && isRoom && (
                        <button
                          type="button"
                          className="chat-reaction who more"
                          aria-label={t('allReactions')}
                          onClick={() => setReactors(m.id)}
                        >+{folded}</button>
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {typers.length > 0 && (
          // The foot of the bubbles is where the reader is already looking, and the
          // face beside the dots is the whole answer: who, not merely that. Two hands
          // on the keys is two faces, and a crowd larger than that is capped rather
          // than turned into a wall of avatars.
          <div className="chat-bubble-row theirs chat-typing-row">
            {typers.slice(0, 2).map(row => (
              <Avatar key={row.id || row.username} user={typerFace(row)} size={28} />
            ))}
            <div className="chat-typing" aria-hidden="true">
              <span className="chat-typing-dots"><span /><span /><span /></span>
              <em>{t('typing')}</em>
            </div>
          </div>
        )}
      </div>

      {draft && <div className="chat-draft-card"><ShareCard target={draft} preview/></div>}

      <div className="chat-compose-wrap">
        {replyTo && (
          <div className="chat-reply-bar">
            <span className="chat-reply-copy">
              <b>{t('replyingTo')} {nameOf(replyTo)}</b>
              <small>{replyTo.deleted ? t('messageDeleted') : replyTo.text}</small>
            </span>
            <button
              type="button"
              className="chat-reply-cancel"
              aria-label={t('cancelReply')}
              onPointerDown={e => e.preventDefault()}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { setReplyTo(null); inputRef.current?.focus({ preventScroll: true }); }}
            >{IC.x}</button>
          </div>
        )}
        {emojiOpen && (
          <div className="emoji-picker" role="dialog" aria-label={t('emojiPicker')}>
            {EMOJIS.map(em => (
              <button
                key={em}
                type="button"
                aria-label={em}
                // Two guards, because the engines move the focus at different moments:
                // Android off the pointer, iOS off the mouse event its tap synthesises.
                // Either one alone leaves the other free to carry the field's focus away,
                // and on iOS keys once dropped cannot be asked back.
                onPointerDown={e => e.preventDefault()}
                onMouseDown={e => e.preventDefault()}
                onClick={() => insertEmoji(em)}
              >{em}</button>
            ))}
          </div>
        )}
        <form className={`chat-compose${chatOff ? ' f-off' : ''}`} onSubmit={submit}>
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={e => { setText(capWords(e.target.value)); noteTyping(); }}
            placeholder={chatOff ? chatOff.msg : t('typeMessage')}
            aria-label={t('typeMessage')}
            title={chatOff ? chatOff.msg : undefined}
            readOnly={!!chatOff}
            maxLength={WORD_CHARS}
            autoComplete="off"
            autoCapitalize="sentences"
            autoCorrect="on"
            enterKeyHint="enter"
            onKeyDown={e => {
              if (e.key === 'Escape') {
                if (replyTo) { e.preventDefault(); setReplyTo(null); }
                return;
              }
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              // Enter sends and Shift plus Enter writes the next line, which is what a
              // reader's fingers already assume in a chat box. The arrow beside the field
              // stays as the door for a phone whose keyboard has no shift within reach.
              if (e.shiftKey) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          {!chatOff && (
            <button
              type="button"
              className="emoji-btn"
              aria-label={t('emojiPicker')}
              aria-expanded={emojiOpen}
              onPointerDown={e => e.preventDefault()}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { setEmojiOpen(v => !v); inputRef.current?.focus({ preventScroll: true }); }}
            >{IC.smile}</button>
          )}
          <button
            type="submit"
            className={`chat-send${chatOff ? ' f-off' : ''}`}
            disabled={chatOff ? false : !text.trim()}
            aria-label={t('send')}
            // A tap on a button takes the focus with it, so sending starts putting the
            // keyboard away one frame before the next message asks for it back. That
            // dismissal-and-re-raise is what makes iOS move the page: at the moment it
            // re-raises, the field is still drawn where the keyboard is landing, so the
            // viewport pans up to reveal it, and pans back once the thread shrinks to the
            // height that is really there. The field is the only thing this screen types
            // into, so the tap is told not to steal it. Submit rides on the click, which
            // this leaves alone. Both moments are covered: Android moves the focus off the
            // pointer and iOS off the mouse event its tap synthesises.
            onPointerDown={e => e.preventDefault()}
            onMouseDown={e => e.preventDefault()}
            {...(chatOff ? chatOff.props : {})}
          >{IC.send}</button>
        </form>
      </div>

      {reactors && (
        <ReactorsSheet kind="message" postId={reactors} onClose={() => setReactors(null)} />
      )}

      {sheet && (
        <RoomPeopleSheet title={sheet.title} sections={sheet.sections} onClose={() => setSheet(null)} />
      )}

      {menu && (() => {
        const row = thread.find(m => m.id === menu.id);
        if (!row) return null;
        const own = row.from === me?.id;
        const held = row.deleted ? null : myReaction('message', row.id);
        return createPortal(
          <div
            ref={placeMenu}
            className="post-menu chat-menu" role="menu"
            style={{ width: MENU_W }}
            onClick={e => e.stopPropagation()}
          >
            {!row.deleted && me && (
              <div className="chat-menu-react" role="group" aria-label={t('reactorsTitle')}>
                {REACTIONS.map(r => (
                  <button
                    key={r.kind}
                    type="button"
                    className={held === r.kind ? 'on' : ''}
                    aria-label={t(r.kind)}
                    aria-pressed={held === r.kind}
                    title={t(r.kind)}
                    // The hold that opened this menu is still under the finger on a
                    // phone, and the focus a tap would move is the compose field's.
                    onPointerDown={e => e.preventDefault()}
                    onClick={() => {
                      react('message', row.id, r.kind);
                      setMenu(null);
                      // The seat goes back to the words in the same gesture that picked the
                      // emoji, which is the only moment a phone will hold a keypad up for a
                      // field. Only when the reader was writing: nobody asks for a keyboard
                      // they never had.
                      if (wasWriting.current) inputRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    <ReactionIcon kind={r.kind} />
                  </button>
                ))}
              </div>
            )}
            <button type="button" role="menuitem" onClick={() => { const r = row; setMenu(null); startReply(r); }}>
              {t('reply')}
            </button>
            {!row.deleted && (
              <button type="button" role="menuitem" onClick={() => { const r = row; setMenu(null); void copyMessage(r); }}>
                {t('copyMessage')}
              </button>
            )}
            {own && !row.deleted && Date.now() - row.ts < EDIT_MS && (
              <button
                type="button" role="menuitem"
                onClick={() => { const r = row; setMenu(null); setEditText(r.text); setEditing(r); }}
              >
                {t('edit')}
              </button>
            )}
            {own && !row.deleted && (
              <button
                type="button" role="menuitem" className="post-menu-item danger"
                onClick={() => { const r = row; setMenu(null); void retractMessage(r); }}
              >
                {t('deleteMessage')}
              </button>
            )}
          </div>,
          document.body
        );
      })()}

      {editing && createPortal(
        <div className="modal-overlay" onClick={e => { e.stopPropagation(); closeEdit(); }}>
          <form
            className="modal-content chat-edit-modal"
            onClick={e => e.stopPropagation()}
            onSubmit={saveEdit}
            role="dialog"
            aria-modal="true"
            aria-label={t('editMessage')}
          >
            <div className="modal-header chat-edit-head">
              <button type="button" className="modal-close" aria-label={t('cancel')} onClick={closeEdit}>{IC.x}</button>
              <b className="chat-edit-title">{t('editMessage')}</b>
              <button type="submit" className="modal-close chat-edit-ok" aria-label={t('saveEdit')} disabled={!editText.trim()}>{IC.check}</button>
            </div>
            <textarea
              ref={editRef}
              className="chat-edit-field"
              value={editText}
              onChange={e => setEditText(capWords(e.target.value))}
              rows={3}
              maxLength={WORD_CHARS}
              aria-label={t('editMessage')}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
            />
            <p className="chat-edit-note">{t('editMarkNote')}</p>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
}
