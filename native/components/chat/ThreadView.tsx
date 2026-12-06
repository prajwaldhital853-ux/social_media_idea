import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, AppState, Easing, KeyboardAvoidingView, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import ChatAvatar from './Avatar';
import ChatBubble from './Bubble';
import ChatBubbleMenu from './BubbleMenu';
import ChatCrowdSheet, { type PeopleSection } from './CrowdSheet';
import ChatEditSheet from './EditSheet';
import ChatEmojiTray from './EmojiSheet';
import ChatGroupAvatar from './GroupAvatar';
import ChatShareCard from './ShareCard';
import ChatToast from './Toast';
import ReactorsSheet from '../ReactorsSheet';
import { useApp } from '../../lib/AppContext';
import { API_BASE } from '../../lib/api';
import { chat as doors, roomKey } from '../../lib/chat';
import useKeyboardBand from '../../lib/useKeyboardBand';
import {
  capWords, dayStart, formatDay, linkOf, num, shareTarget, WORD_CHARS,
  type ChatMsg, type ChatPerson,
} from '../../lib/chat';
import type { ReactionKind } from '../../lib/feed';
import {
  applyReaction, applyReceipt, editText, findPerson, ingest,
  ingestRoom, loadFeatureLock, loadGroupOlder, loadGroupThread, loadOlder, loadThread,
  markGroupRead, markThreadRead, openRoomStream, pullPresence, reactMessage, readCrowd, retractText, sendGroupMessage,
  sendText, showToast, startChat, useChatStore,
} from '../../lib/chatStore';

// Expo Go carries this; a tree that has not installed it yet falls back to the
// site's own refusal path, which hands the words over in a toast.
let clipboard: { setTextAsync?: (value: string) => Promise<void> } | null = null;
try {
  clipboard = require('expo-clipboard');
} catch {
  clipboard = null;
}

// The composer row, so the toast is read above the words being typed and not over them.
const COMPOSE = 60;

interface Props {
  /** The member on the far side of a pair, named by their handle. */
  handle?: string;
  /** The room's own number. One of the two is given; the screen is otherwise the same. */
  roomId?: string;
  seed?: string;
  promo?: string;
}

/**
 * One thread, drawn twice: the site's `.chat-view` at phone width, for a pair and for a
 * room. Everything below the header is shared, because a crowd sends the same words,
 * answers the same gestures and keeps the same keyboard as two people do.
 *
 * What differs is who is speaking. A pair already knows, so its bubbles are naked; a room
 * puts the sender's name over every word that is not this seat's, and the row is filed
 * under `g<pk>` rather than under a member so a room is never read as the person who
 * happens to share its number.
 *
 * `?seed=` and `?promo=` arrive from an advert's "Message now" button, exactly as
 * they do on the web: the sentence fills the composer for the reader to send, and
 * the campaign is spent on the first message that actually leaves it.
 */
export default function ChatThreadView({ handle = '', roomId = '', seed = '', promo = '' }: Props) {
  const router = useRouter();
  const isRoom = !!roomId;
  const key = isRoom ? roomKey(roomId) : '';
  const { me, t, lang, theme } = useApp();
  const insets = useSafeAreaInsets();
  const store = useChatStore();
  const meId = me ? String(me.id) : '';

  const [text, setText] = useState(seed);
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; bottom: number; top: number } | null>(null);
  /** The open menu's row, read through a ref so the bubbles' handlers never change. */
  const menuId = useRef<string | null>(null);
  const [editing, setEditing] = useState<ChatMsg | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // Who is writing, filed per hand rather than per thread: a room has more than one
  // keyboard, and one flag could only ever report that *somebody* was thinking.
  const [typing, setTyping] = useState<Record<string, { id: string; username: string }>>({});
  const [screen, setScreen] = useState({ width: 0, height: 0 });
  const [asked, setAsked] = useState(false);
  /** Which row's crowd of faces is being read, by its own id rather than by a number. */
  const [reactors, setReactors] = useState<ChatMsg | null>(null);
  /** Who of the room is at their screen, and how many the room holds. */
  const [crowd, setCrowd] = useState<{ online: ChatPerson[]; total: number } | null>(null);
  /** The crowd a name is being read from: the online half, or who passed one line. */
  const [people, setPeople] = useState<{ title: string; sections: PeopleSection[] } | null>(null);

  // Whether the keys are up is all this screen asks of them. The overlap itself is
  // measured by the avoider below, which shrinks the column to the band left above the
  // keys exactly as the site binds .chat-view to --visible-height.
  const band = useKeyboardBand();
  const kb = band.keyboard;

  const list = useRef<ScrollView | null>(null);
  const field = useRef<TextInput | null>(null);
  const atFoot = useRef(true);
  /** How far the column's foot sits below the visible band, as the list last reported it. */
  const gap = useRef(0);
  const beat = useRef<ReturnType<typeof setInterval> | null>(null);
  const flying = useRef(false);
  const paged = useRef(false);
  const wire = useRef<WebSocket | null>(null);
  /** Whether the room's live line is holding it, which is what keeps the poll quiet. */
  const streaming = useRef(false);
  const typed = useRef(0);
  // One fade per hand: a member who stopped typing two minutes ago is not still
  // thinking, and a single shared timer would keep the row lit for whoever typed last.
  const faded = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  /** File a keystroke under the person who made it, and let it go stale on its own. */
  const heardTyping = useCallback((row?: { by?: string; id?: string | number } | null) => {
    const username = String(row?.by ?? '');
    const id = String(row?.id ?? '');
    // The id is what a room's crowd needs and the handle what a pair has always
    // carried, so either one files the beat and neither one is demanded.
    const key = id || username;
    if (!key || key === meId) return;
    setTyping(prev => ({ ...prev, [key]: { id, username } }));
    if (faded.current[key]) clearTimeout(faded.current[key]);
    faded.current[key] = setTimeout(() => {
      delete faded.current[key];
      setTyping(prev => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 3000);
  }, [meId]);
  /** Read after the answer lands, when the render's own `kb` is a snapshot of before. */
  const keysUp = useRef(false);
  keysUp.current = !!kb;

  // The cache holds the person as the inbox named them; a cold link asks the
  // profile door once and keeps the handle if that person is gone.
  const cached = useMemo<ChatPerson | null>(() => {
    if (isRoom) return null;
    const hit = Object.values(store.persons).find(p => p.username === handle);
    return hit || null;
  }, [store.persons, handle, isRoom]);
  const [ghost, setGhost] = useState<ChatPerson | null>(null);
  const person = isRoom ? null : (cached || ghost);
  const group = isRoom ? store.groups[key] : undefined;

  useEffect(() => {
    if (isRoom || !handle || cached) return undefined;
    let live = true;
    void findPerson(handle).then(row => { if (live && !row) setAsked(true); setGhost(row); });
    return () => { live = false; };
  }, [handle, cached, isRoom]);

  useEffect(() => {
    if (!meId) return;
    startChat(meId);
    void loadFeatureLock();
  }, [meId]);

  // One drawer for both shapes: a pair's is held by the member's id, a room's by `g<pk>`.
  const peer = isRoom ? key : (person?.id || '');
  const state = peer ? store.threads[peer] : undefined;
  const rows = useMemo<ChatMsg[]>(() => (state?.rows || []).slice().sort((a, b) => a.ts - b.ts), [state?.rows]);
  const paging = state?.paging;
  const opening = !!peer && !paging?.loaded;

  // Opening a thread is the read receipt, and the server decides how far it reaches.
  useEffect(() => {
    if (!meId || !peer) return;
    if (isRoom) {
      void loadGroupThread(meId, roomId);
      void markGroupRead(meId, roomId);
      return;
    }
    if (!person) return;
    void loadThread(meId, person);
    void markThreadRead(meId, person);
  }, [meId, peer, isRoom, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pair's socket is addressed by two names and cannot carry a crowd, so a room
  // keeps to its own door instead: the same event stream the site reads, opened as a
  // long XHR because React Native ships no EventSource of its own.
  useEffect(() => {
    if (!person || !meId || isRoom) return undefined;
    let stopped = false;
    let socket: WebSocket | null = null;
    let attempts = 0;
    let again: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (stopped || socket) return;
      const ws = new WebSocket(`${API_BASE.replace(/^http/, 'ws')}/ws/chat/${person.username}/`);
      socket = ws;
      wire.current = ws;
      ws.onmessage = ev => {
        let data: {
          kind?: string; message?: unknown; state?: 'delivered' | 'read';
          kinds?: Record<string, unknown>; by?: string; id?: string | number;
        };
        try {
          data = JSON.parse(String(ev.data));
        } catch { return; }
        // A frame whose body is `null` parses without complaint, and reading `kind` off it
        // throws inside a socket event React has no part in.
        if (!data || typeof data !== 'object') return;
        if (data.kind === 'message' && data.message) ingest(meId, person.id, data.message);
        else if (data.kind === 'typing') heardTyping(data);
        else if (data.kind === 'read') applyReceipt(person.id, 'read');
        else if (data.kind === 'delivered') applyReceipt(person.id, 'delivered');
        else if (data.kind === 'reaction') applyReaction(person.id, String(data.message ?? ''), data.kinds || {});
      };
      ws.onclose = () => {
        if (socket === ws) { socket = null; wire.current = null; }
        if (stopped) return;
        attempts += 1;
        if (attempts >= 3) return;
        again = setTimeout(connect, Math.min(1000 * 2 ** attempts, 15000));
      };
      ws.onerror = () => { try { ws.close(); } catch { /* already gone */ } };
    };

    connect();
    return () => {
      stopped = true;
      if (again) clearTimeout(again);
      for (const key of Object.keys(faded.current)) clearTimeout(faded.current[key]);
      faded.current = {};
      if (socket) { socket.onclose = null; socket.close(); }
      wire.current = null;
    };
  }, [person?.id, meId, isRoom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!meId || !isRoom || !roomId) return undefined;
    return openRoomStream(roomId, {
      message: row => {
        ingestRoom(meId, roomId, row);
        // The room is open, so a word that lands is a word that was read on arrival.
        void markGroupRead(meId, roomId, true);
      },
      reaction: frame => applyReaction(roomKey(roomId), String(frame?.message ?? ''), (frame?.kinds || {}) as Record<string, unknown>),
      typing: heardTyping,
      // A room has no receipt: one stamp cannot speak for the crowd, so the door sends
      // none and the pair's `applyReceipt` is simply never reached here.
      live: on => { streaming.current = on; },
    });
  }, [meId, isRoom, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The poll is the last of the wires and runs only while the live one is not
  // holding the thread, so a quiet conversation costs a page now and then.
  useEffect(() => {
    if (!meId || !peer) return undefined;
    const tick = () => {
      if (AppState.currentState !== 'active') return;
      if (isRoom ? streaming.current : !!wire.current) return;
      if (isRoom) void loadGroupThread(meId, roomId, { refresh: true });
      else if (person) void loadThread(meId, person, { refresh: true });
    };
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [meId, peer, isRoom, roomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The room's own beat for who is at a screen. Thirty seconds is the cadence the badges
  // already run at, and that call is what stamps the answer, so asking any faster would
  // read the same set of marks twice and learn nothing new between them.
  useEffect(() => {
    if (!meId || !isRoom || !roomId) return undefined;
    let live = true;
    const read = () => {
      if (AppState.currentState !== 'active') return;
      void pullPresence(roomId).then(row => { if (live && row) setCrowd(row); });
    };
    read();
    const at = setInterval(read, 30000);
    return () => { live = false; clearInterval(at); };
  }, [meId, isRoom, roomId]);

  // The seat the composer keeps while the keys are away, and the beat the thread is
  // re-pinned on. The lift itself is not calculated here at all: the avoider below keeps
  // the column inside the band the phone leaves visible, so the composer is carried up
  // with it at its own height -- the site's .chat-view / --visible-height rule, and the
  // same one iOS has always used. A strip added here instead competes with the composer
  // for the column's height, which is what stretched the field instead of moving it.
  const keys = kb ? Math.max(0, kb - insets.bottom) : insets.bottom;
  const seat = kb ? 0 : insets.bottom;

  // The keys shrink the column the thread is drawn in, so a reader standing at its
  // foot is re-pinned once the move settles. Held, not glided: an animated follow
  // reads as the page throwing itself up the screen. Android settles sooner than iOS
  // but not in the same frame, since the band narrows on the keys' own event.
  useEffect(() => {
    if (!atFoot.current) return undefined;
    const id = setTimeout(
      () => { if (atFoot.current) pin(); },
      Platform.OS === 'ios' ? 260 : 120,
    );
    return () => clearTimeout(id);
  }, [keys, seat]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Walk the column back to its foot, and keep walking for a few frames. The phone
   * answers with a content size before the new bubble is laid out inside it, and the
   * anchor `maintainVisibleContentPosition` holds for older history pulls the offset
   * back up behind that: one call is what lets a thread open in the middle of itself
   * and leaves the line just sent standing under the composer. A reader who drags away
   * mid-beat is left where they put themselves, because the beat reads the same foot
   * the column does.
   */
  const pin = () => {
    atFoot.current = true;
    // The foot is unknown until the column reports it, so the first tick always walks and a
    // later one stops the moment the list says it arrived. Walking past that is the thread
    // jumping under the keys for no reason, which is what read as the keypad flickering.
    gap.current = Number.POSITIVE_INFINITY;
    if (beat.current) clearInterval(beat.current);
    let n = 0;
    beat.current = setInterval(() => {
      if (!atFoot.current || gap.current <= 1 || ++n > 6) {
        if (beat.current) clearInterval(beat.current);
        beat.current = null;
        return;
      }
      list.current?.scrollToEnd({ animated: false });
    }, 70);
  };

  useEffect(() => () => {
    if (beat.current) clearInterval(beat.current);
  }, []);

  // A thread is opened at its newest line, the way the site's column lands. The page
  // arrives after the first paint, so the foot is chased once the rows are drawn rather
  // than trusting the one content-size answer the column gives on the way in.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || !paging?.loaded || !rows.length) return;
    landed.current = true;
    pin();
  }, [paging?.loaded, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The column is held by the distance between the reader and its foot, not by the
  // row that happens to be newest: inside FOOT_PIN the thread follows new messages
  // and the keyboard, outside it the thread keeps the history they climbed to.
  const hold = () => {
    // A page of older history lands above the foot and must not drag the reader down
    // with it; `maintainVisibleContentPosition` keeps that row on screen instead.
    if (paged.current) { paged.current = false; return; }
    if (atFoot.current) pin();
  };

  const submit = async () => {
    const body = text.trim();
    if (!body || !peer || flying.current) return;
    if (!isRoom && !person) return;
    // The words leave the field as they leave the phone. They used to wait for the
    // answer, which read as a tap that did nothing: the line sat there a second or two,
    // and a reader who tapped again sent the message twice. The bubble under the thumb is
    // the answer now, and the field is free for the next line.
    setText('');
    setReplyTo(null);
    setEmojiOpen(false);
    flying.current = true;
    // The store write happens in the call's own synchronous part, so the bubble is in
    // the list before the next line of this function runs.
    const sent = isRoom
      ? sendGroupMessage(meId, roomId, body, { replyTo, senderName: me?.name || me?.username || '' })
      : sendText(meId, person as ChatPerson, body, { promo, replyTo });
    // The line just written belongs on the last row now, not when the server agrees:
    // the answer only moves the tick under a bubble the reader can already read. Chasing
    // the foot after the round trip is what made a send feel slow, because the new row
    // sat below the visible band for the whole of it.
    pin();
    const ok = await sent;
    flying.current = false;
    if (!ok) {
      // A refused message gives its words back rather than costing the reader the sentence.
      setText(prev => (prev.trim() ? `${body}\n${prev}` : body));
      return;
    }
    // The field keeps the seat, but only when the phone has taken the keys down. Asking
    // for focus while they are still up is the blink the reader was seeing.
    if (!keysUp.current) setTimeout(() => field.current?.focus(), 60);
  };

  const noteTyping = () => {
    if (Date.now() - typed.current < 2000) return;
    // A notice is only worth a request on a line that is already answering: a dead wire
    // would make this a second thing failing while the thread is quiet.
    const ws = wire.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      typed.current = Date.now();
      ws.send(JSON.stringify({ type: 'typing' }));
      return;
    }
    if (isRoom ? !streaming.current : !!wire.current) return;
    typed.current = Date.now();
    if (isRoom) void doors.groupTyping(roomId).catch(() => {});
    else if (person) void doors.typing(person.username).catch(() => {});
  };

  const copy = async (row: ChatMsg) => {
    try {
      await clipboard?.setTextAsync?.(row.text);
      showToast(t('messageCopied'));
    } catch {
      // A device that refuses the clipboard still hands over the words.
      showToast(row.text);
    }
  };

  const insertEmoji = (em: string) => {
    setText(prev => capWords(prev + em));
    field.current?.focus();
  };

  // Held in a ref rather than in the closure: a handler that reads `menu` is a new function
  // on every render, which hands every bubble a new prop and asks them all to re-draw. The
  // one that got tapped is the only one whose face changed.
  const openMenu = useCallback((
    row: ChatMsg,
    node: { measure: (cb: (x: number, y: number, w: number, h: number, px: number, py: number) => void) => void } | null,
  ) => {
    if (menuId.current === row.id) {
      menuId.current = null;
      setMenu(null);
      return;
    }
    menuId.current = row.id;
    if (!node) {
      setMenu({ id: row.id, x: 12, y: 120, bottom: 136, top: 120 });
      return;
    }
    node.measure((_x, _y, _w, h, px, py) => setMenu({ id: row.id, x: px, y: py, bottom: py + h, top: py }));
  }, []);

  const answerRow = useCallback((row: ChatMsg) => {
    if (!row.deleted) setReplyTo(row);
  }, []);

  const reactRow = useCallback((row: ChatMsg, kind: ReactionKind) => {
    if (peer) void reactMessage(peer, row.id, kind);
  }, [peer]);

  const closeMenu = useCallback(() => {
    menuId.current = null;
    setMenu(null);
  }, []);

  const menuRow = menu ? rows.find(m => m.id === menu.id) : null;
  const draftTarget = useMemo(() => {
    const link = linkOf(text);
    return link ? shareTarget(link) : null;
  }, [text]);
  const chatOff = !!store.messagesOff;

  // A room's face is the member who spoke, read out of the crowd the thread already
  // holds; the server's own title for them is the fallback when nobody has been met.
  const faceOf = useCallback((row: ChatMsg): ChatPerson | null => (
    row.from === meId ? null : (store.persons[row.from] || null)
  ), [store.persons, meId]);

  const typers = Object.values(typing);
  /** The face of a hand on the keys. The crowd the thread already holds answers for a
   *  room, and a pair has the one face it is talking to. */
  const typerFace = useCallback((row: { id: string; username: string }): ChatPerson | null => {
    const known = (row.id ? store.persons[row.id] : undefined)
      || Object.values(store.persons).find(p => p.username === row.username);
    if (known) return known;
    if (!isRoom && person && (person.id === row.id || person.username === row.username)) return person;
    return row.username || row.id ? { id: row.id, username: row.username, name: row.username } : null;
  }, [store.persons, isRoom, person]);

  const memberCount = group?.count || group?.members?.length || (group?.faces?.length || 0);
  const title = isRoom ? (group?.name || t('groupUntitled')) : (person?.name || handle);
  // The crowd's own number is the one the room's page says, and the online half of it is
  // what the head line now wears: a member count that only moved when somebody was thrown
  // out told the reader nothing about the room they were standing in.
  const onlineCount = crowd ? crowd.online.length : (group?.online ?? 0);
  const totalMembers = crowd?.total || memberCount;
  const subtitle = isRoom
    ? t('groupOnlineOf', { online: String(num(onlineCount, lang)), total: String(num(totalMembers, lang)) })
    : `@${person?.username || handle}`;

  /** The faces behind the head line. A tap asks again, because "online" is a word about now. */
  const openOnline = useCallback(() => {
    if (!isRoom) return;
    void pullPresence(roomId).then(row => {
      if (!row) { showToast(t('listFailed')); return; }
      setCrowd(row);
      setPeople({
        title: t('onlinePeople'),
        sections: [{ label: t('onlineNow'), people: row.online, empty: t('nobodyOnline'), dot: true }],
      });
    });
  }, [isRoom, roomId, t]);

  const openReads = useCallback((row: ChatMsg) => {
    if (!isRoom) return;
    void readCrowd(roomId, row.id).then(page => {
      if (!page) { showToast(t('readsFailed')); return; }
      setPeople({
        title: t('messageReadBy'),
        sections: [
          { label: t('readAlready'), people: page.read, empty: t('nobodyReadYet') },
          { label: t('notReadYet'), people: page.notRead, empty: t('everybodyRead') },
        ],
      });
    });
  }, [isRoom, roomId, t]);

  // A day band between two rows that are not on the same date, the site's own rule.
  const turns = useMemo(() => {
    let lastDay = 0;
    const out: { key: string; kind: 'day' | 'msg'; ts: number; row?: ChatMsg }[] = [];
    for (const row of rows) {
      const day = dayStart(row.ts);
      if (day !== lastDay) {
        out.push({ key: `day-${row.id}`, kind: 'day', ts: day });
        lastDay = day;
      }
      out.push({ key: row.id, kind: 'msg', ts: row.ts, row });
    }
    return out;
  }, [rows]);

  const openRoom = () => {
    if (isRoom) { router.push(`/messages/g/${roomId}/info`); return; }
    if (person?.username || handle) router.push(`/u/${person?.username || handle}`);
  };

  const retry = () => {
    if (isRoom) void loadGroupThread(meId, roomId, { refresh: true });
    else if (person) void loadThread(meId, person, { refresh: true });
  };

  return (
    // One mechanism on both phones, the site's own: the column is kept inside the band the
    // phone leaves visible and everything in it re-lays, so the composer is shifted up by
    // the avoider's measure of the keys rather than pushed by a strip of our own.
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.paper }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <SafeAreaView style={styles.view} edges={['top']} onLayout={e => {
        const box = e.nativeEvent.layout;
        setScreen({
          width: box.width,
          height: box.height,
        });
      }}>
        <View style={[styles.header, { borderBottomColor: theme.line }]}>
          <Pressable
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('back')}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/messages'); }}
            style={styles.iconBtn}
          >
            <Ionicons name="chevron-back" size={20} color={theme.ink} />
          </Pressable>
          {/* The name is the door: a room's own page says who is inside and who runs it,
              and a pair's same tap goes to the profile. */}
          {/* The name is the door: a room's own page says who is inside and who runs it,
              and a pair's same tap goes to the profile. The line under it is a door of its
              own -- a room's counts the crowd and opens whoever is at a screen. */}
          <View style={styles.headerId}>
            <Pressable accessibilityRole="button" onPress={openRoom} hitSlop={6}>
              {isRoom
                ? <ChatGroupAvatar group={group || null} size={38} />
                : !!person && <ChatAvatar person={person} size={38} />}
            </Pressable>
            <View style={styles.headerCopy}>
              <Pressable accessibilityRole="button" onPress={openRoom} hitSlop={6} style={styles.headerLine}>
                <Text allowFontScaling={false} numberOfLines={1} style={[styles.headerName, { color: theme.ink }]}>
                  {title}
                  {!isRoom && person?.verified ? ' ✓' : ''}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isRoom ? t('onlinePeople') : undefined}
                onPress={isRoom ? openOnline : openRoom}
                hitSlop={6}
                style={styles.headerLine}
              >
                <Text allowFontScaling={false} numberOfLines={1} style={[styles.headerHandle, { color: theme.muted }]}>
                  {subtitle}
                </Text>
              </Pressable>
            </View>
          </View>
          <View style={{ width: 36 }} />
        </View>

        <ScrollView
          ref={list}
          style={[styles.thread, { backgroundColor: theme.calm }]}
          contentContainerStyle={styles.threadBody}
          // The list must not claim a touch that belongs to a bubble: under `handled` a
          // ScrollView takes the press, blurs the composer to put the keys down, and the
          // hold never reaches the message it began on.
          keyboardShouldPersistTaps="always"
          onContentSizeChange={() => hold()}
          onScroll={e => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            gap.current = contentSize.height - contentOffset.y - layoutMeasurement.height;
            atFoot.current = gap.current <= 44;
          }}
          scrollEventThrottle={16}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        >
          {paging?.error && !rows.length && (
            <View style={styles.older}>
              <Pressable
                accessibilityRole="button"
                onPress={retry}
                style={[styles.olderBtn, { borderColor: theme.line, backgroundColor: theme.surface }]}
              >
                <Text allowFontScaling={false} style={{ color: theme.muted, fontSize: 12.5 }}>{t('retry')}</Text>
              </Pressable>
            </View>
          )}
          {paging?.hasMore && !!rows.length && (
            <View style={styles.older}>
              <Pressable
                accessibilityRole="button"
                disabled={!!paging.loading}
                onPress={() => {
                  if (!peer) return;
                  paged.current = true;
                  if (isRoom) void loadGroupOlder(meId, roomId);
                  else if (person) void loadOlder(meId, person);
                }}
                style={[styles.olderBtn, { borderColor: theme.line, backgroundColor: theme.surface }, !!paging.loading && styles.off]}
              >
                <Text allowFontScaling={false} style={{ color: theme.muted, fontSize: 12.5 }}>
                  ↑ {t('loadMore')}
                </Text>
              </Pressable>
            </View>
          )}

          {opening ? (
            <View style={styles.skeleton}>
              <View style={[styles.skRow, { backgroundColor: theme.surface }]} />
              <View style={[styles.skRow, { backgroundColor: theme.surface, alignSelf: 'flex-end', width: '46%' }]} />
              <View style={[styles.skRow, { backgroundColor: theme.surface }]} />
            </View>
          ) : !rows.length ? (
            <View style={styles.intro}>
              {isRoom ? (
                // A room's empty column says what is missing rather than who: the crowd is
                // already named at the head, and the first word is the only thing left.
                <>
                  <ChatGroupAvatar group={group || null} size={76} />
                  <Text allowFontScaling={false} style={[styles.introName, { color: theme.ink }]}>{title}</Text>
                  <Text allowFontScaling={false} style={[styles.introHandle, { color: theme.muted }]}>
                    {t('groupEmpty')}
                  </Text>
                </>
              ) : person && (
                <>
                  <ChatAvatar person={person} size={76} />
                  <Text allowFontScaling={false} style={[styles.introName, { color: theme.ink }]}>
                    {person.name}
                    {person.verified ? ' ✓' : ''}
                  </Text>
                  <Text allowFontScaling={false} style={[styles.introHandle, { color: theme.muted }]}>@{person.username}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { if (chatOff) { showToast(t('off_messages')); return; } void sendText(meId, person, '👋', { promo }); }}
                    style={[styles.wave, { borderColor: theme.line, backgroundColor: theme.paper }]}
                  >
                    <Text allowFontScaling={false} style={{ color: theme.ink, fontSize: 14, fontWeight: '700' }}>
                      {'👋'} {t('sayHi')}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : (
            turns.map(turn => (
              turn.kind === 'day'
                ? (
                  <View key={turn.key} style={[styles.day, { borderColor: theme.line, backgroundColor: theme.paper }]}>
                    <Text allowFontScaling={false} style={[styles.dayText, { color: theme.muted }]}>
                      {turn.ts === dayStart(Date.now())
                        ? t('today')
                        : formatDay(turn.ts, lang, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </Text>
                  </View>
                )
                : (
                  <ChatBubble
                    key={turn.key}
                    row={turn.row as ChatMsg}
                    meId={meId}
                    other={(isRoom ? faceOf(turn.row as ChatMsg) : person) as ChatPerson}
                    isRoom={isRoom}
                    face={isRoom ? faceOf(turn.row as ChatMsg) : null}
                    onReply={answerRow}
                    onMenu={openMenu}
                    onReact={reactRow}
                    onWho={isRoom ? row => setReactors(row) : undefined}
                    onReads={isRoom ? openReads : undefined}
                  />
                )
            ))
          )}

          {/* The hands at work, told where the words land rather than under the field, and
              wearing the face of each person typing. Two hands, two faces. */}
          {typers.length > 0 && (
            <View style={styles.typing}>
              {typers.slice(0, 2).map(row => (
                <ChatAvatar key={row.id || row.username} person={typerFace(row)} size={28} />
              ))}
              <View style={[styles.typingBubble, { backgroundColor: theme.tint }]}>
                <Dot delay={0} />
                <Dot delay={180} />
                <Dot delay={360} />
                <Text allowFontScaling={false} style={[styles.typingText, { color: theme.muted }]}>{t('typing')}</Text>
              </View>
            </View>
          )}
        </ScrollView>

        {!!draftTarget && (
          <View style={[styles.draftCard, { borderTopColor: theme.line, backgroundColor: theme.paper }]}>
            <ChatShareCard target={draftTarget} preview />
          </View>
        )}

        <View style={[styles.composeWrap, { borderTopColor: theme.line, backgroundColor: theme.paper }]}>
          {replyTo && (
            <View style={[styles.replyBar, { backgroundColor: theme.surface }]}>
              <View style={styles.replyCopy}>
                <Text allowFontScaling={false} numberOfLines={1} style={[styles.replyName, { color: theme.brand }]}>
                  {t('replyingTo')} {replyTo.from === meId ? t('you') : (replyTo.senderName || faceOf(replyTo)?.name || person?.name || replyTo.from)}
                </Text>
                <Text allowFontScaling={false} numberOfLines={1} style={[styles.replyText, { color: theme.muted }]}>
                  {replyTo.deleted ? t('messageDeleted') : replyTo.text}
                </Text>
              </View>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('cancelReply')}
                onPress={() => { setReplyTo(null); field.current?.focus(); }}
                style={styles.replyCancel}
              >
                <Ionicons name="close" size={15} color={theme.muted} />
              </Pressable>
            </View>
          )}
          {emojiOpen && (
            <View style={styles.trayWrap}>
              <ChatEmojiTray onPick={insertEmoji} />
            </View>
          )}
          <View style={styles.compose}>
            <TextInput
              ref={field}
              value={text}
              onChangeText={(v) => { setText(capWords(v)); noteTyping(); }}
              placeholder={chatOff ? t('off_messages') : t('typeMessage')}
              placeholderTextColor={theme.muted}
              accessibilityLabel={t('typeMessage')}
              multiline
              editable={!chatOff}
              maxLength={WORD_CHARS}
              autoCapitalize="sentences"
              autoCorrect
              // The return key writes a line, the same way the site's field does now. A
              // sentence that wants a second line under it is written with the key that
              // is already under the thumb, and the arrow beside the field is the door
              // that sends.
              submitBehavior="newline"
              blurOnSubmit={false}
              style={[styles.input, { color: theme.ink, backgroundColor: theme.surface }]}
            />
            {!chatOff && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('emojiPicker')}
                onPress={() => { setEmojiOpen(v => !v); field.current?.focus(); }}
                style={[styles.emojiBtn, emojiOpen && { backgroundColor: theme.brandTint }]}
              >
                <Ionicons name={emojiOpen ? 'happy' : 'happy-outline'} size={21} color={emojiOpen ? theme.brand : theme.muted} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('send')}
              onPress={() => {
                if (chatOff) { showToast(t('off_messages')); return; }
                void submit();
              }}
              disabled={!chatOff && !text.trim()}
              style={({ pressed }) => [
                styles.send,
                { backgroundColor: theme.brand },
                (!chatOff && !text.trim()) && styles.off,
                pressed && { transform: [{ scale: 0.92 }] },
              ]}
            >
              <Ionicons name="paper-plane" size={19} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {/* A thread carries no tab strip, the way the site drops its own rail once a
            conversation is open: the back arrow at the head is the way out. All that sits
            under the composer is its seat -- the phone's own bar, and only while the keys
            are away, since the band the column keeps stops at their top. */}
        {seat > 0 && (
          <View style={{ height: seat, flexShrink: 0, backgroundColor: theme.paper }} />
        )}
      </SafeAreaView>

      {menuRow && menu && screen.width > 0 && (
        <ChatBubbleMenu
          row={menuRow}
          meId={meId}
          box={{ x: menu.x, y: menu.y, bottom: menu.bottom, top: menu.top }}
          screen={screen}
          onClose={closeMenu}
          onReply={() => { if (!menuRow.deleted) setReplyTo(menuRow); }}
          onCopy={() => void copy(menuRow)}
          onEdit={() => setEditing(menuRow)}
          onRetract={() => { if (peer) void retractText(peer, menuRow.id).then(ok => { if (ok) showToast(t('messageDeletedToast')); }); }}
          onReact={kind => { if (peer) void reactMessage(peer, menuRow.id, kind); }}
        />
      )}

      {editing && peer && (
        <ChatEditSheet
          row={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const ok = await editText(meId, peer, editing.id, body, isRoom ? roomId : undefined);
            if (ok) setEditing(null);
            return ok;
          }}
        />
      )}

      {/* Who left a face on somebody else's word, read off the same door the post card
          uses. A pair never asks: there is only one other person, and they are here. */}
      {reactors && (
        <ReactorsSheet
          kind="message"
          postId={reactors.id}
          total={Object.values(reactors.reactions || {}).reduce((n, v) => n + (Number(v) || 0), 0)}
          counts={reactors.reactions || {}}
          onClose={() => setReactors(null)}
          onToast={(message) => showToast(message)}
        />
      )}

      {/* The crowd behind a number: whoever is at a screen, and whoever has passed one line.
          Both are named lists the head of the room and a sender's tick each open. */}
      {people && (
        <ChatCrowdSheet
          title={people.title}
          sections={people.sections}
          onClose={() => setPeople(null)}
        />
      )}

      {/* The pill clears the composer it sits above. It hangs off the same padded band,
          so the keys need no mention here. */}
      <ChatToast offset={COMPOSE} />
      {asked && !isRoom && !person && (
        <View style={styles.missing}>
          <Text allowFontScaling={false} style={{ color: theme.ink, fontSize: 14 }}>{t('noUser')}</Text>
        </View>
      )}
      {isRoom && !group && paging?.loaded && (
        <View style={styles.missing}>
          <Text allowFontScaling={false} style={{ color: theme.ink, fontSize: 14 }}>{t('groupGone')}</Text>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

/** One of the three dots the site bounces while the other half is writing. */
function Dot({ delay, color }: { delay: number; color?: string }) {
  const { theme } = useApp();
  const drop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.delay(delay),
      Animated.timing(drop, { toValue: 1, duration: 330, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(drop, { toValue: 0, duration: 330, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <Animated.View
      style={{
        width: 5,
        height: 5,
        borderRadius: 3,
        backgroundColor: color || theme.muted,
        opacity: drop.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }),
        transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [0, -3] }) }],
      }}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  view: { flex: 1 },
  // .detail-header: 56 tall, 6/10 padding, a hairline under a paper bar.
  header: {
    minHeight: 56,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  headerId: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  headerCopy: { flex: 1, minWidth: 0, gap: 1 },
  // Each line of the head keeps to its own width, so the tap is exactly as wide as the
  // words it names and the name's ellipsis still lands inside the column.
  headerLine: { alignSelf: 'flex-start', maxWidth: '100%' },
  headerName: { fontSize: 15, fontWeight: '700' },
  headerHandle: { fontSize: 12 },
  thread: { flex: 1 },
  // .chat-thread::before { margin-top: auto } — an empty column hangs its content
  // at the foot instead of the head, which is what a chat looks like.
  threadBody: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 8,
  },
  skeleton: { gap: 10, paddingVertical: 8 },
  skRow: { height: 34, width: '62%', borderRadius: 16 },
  day: {
    alignSelf: 'center',
    marginTop: 12,
    marginBottom: 8,
    marginHorizontal: 8,
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dayText: { fontSize: 11.5, fontWeight: '700' },
  older: { alignItems: 'center', paddingTop: 2, paddingBottom: 12 },
  olderBtn: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  intro: { alignItems: 'center', gap: 7, paddingVertical: 40, paddingHorizontal: 20 },
  introName: { fontSize: 17, fontWeight: '700', marginTop: 6 },
  introHandle: { fontSize: 13 },
  wave: {
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // .chat-compose { flex-shrink: 0 }: the composer's own height is never part of what the
  // band takes back, so narrowing the column for the keys moves it instead of squeezing it.
  draftCard: { borderTopWidth: StyleSheet.hairlineWidth, padding: 12, paddingBottom: 4, flexShrink: 0 },
  composeWrap: { borderTopWidth: StyleSheet.hairlineWidth, flexShrink: 0 },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginTop: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 8,
  },
  replyCopy: { flex: 1, minWidth: 0, gap: 1 },
  replyName: { fontSize: 11.5, fontWeight: '700' },
  replyText: { fontSize: 12.5 },
  replyCancel: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  trayWrap: { paddingHorizontal: 10 },
  compose: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  input: {
    flex: 1,
    minWidth: 0,
    borderRadius: 22,
    paddingVertical: 11,
    paddingHorizontal: 16,
    fontSize: 16,
    lineHeight: 22,
    maxHeight: 120,
    textAlignVertical: 'center',
  },
  emojiBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  send: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  off: { opacity: 0.45 },
  typing: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2, flexShrink: 0 },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 16,
  },
  typingText: { fontSize: 12, marginLeft: 4 },
  missing: { position: 'absolute', left: 12, right: 12, top: 70, alignItems: 'center' },
});
