import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, AppState, Easing, KeyboardAvoidingView, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import ChatAvatar from '../../components/chat/Avatar';
import ChatBubble from '../../components/chat/Bubble';
import ChatBubbleMenu from '../../components/chat/BubbleMenu';
import ChatEditSheet from '../../components/chat/EditSheet';
import ChatEmojiTray from '../../components/chat/EmojiSheet';
import ChatShareCard from '../../components/chat/ShareCard';
import ChatToast from '../../components/chat/Toast';
import { useApp } from '../../lib/AppContext';
import { API_BASE } from '../../lib/api';
import { chat as doors } from '../../lib/chat';
import useKeyboardBand from '../../lib/useKeyboardBand';
import {
  capWords, dayStart, formatDay, linkOf, shareTarget, WORD_CHARS,
  type ChatMsg, type ChatPerson,
} from '../../lib/chat';
import type { ReactionKind } from '../../lib/feed';
import {
  applyReaction, applyReceipt, editText, findPerson, ingest, loadFeatureLock, loadOlder, loadThread,
  markThreadRead, reactMessage, retractText, sendText, showToast, startChat, useChatStore,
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

/**
 * One thread, addressed by the other person's handle. The screen is the site's
 * `.chat-view` at phone width: the header that names them, the column that holds
 * its foot, the composer that keeps the keyboard, and the bubble's own menu.
 *
 * `?seed=` and `?promo=` arrive from an advert's "Message now" button, exactly as
 * they do on the web: the sentence fills the composer for the reader to send, and
 * the campaign is spent on the first message that actually leaves it.
 */
export default function ChatScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ handle: string; seed?: string; promo?: string }>();
  const handle = String(params.handle || '');
  const { me, t, lang, theme } = useApp();
  const insets = useSafeAreaInsets();
  const store = useChatStore();
  const meId = me ? String(me.id) : '';

  const [text, setText] = useState(params.seed || '');
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; bottom: number; top: number } | null>(null);
  /** The open menu's row, read through a ref so the bubbles' handlers never change. */
  const menuId = useRef<string | null>(null);
  const [editing, setEditing] = useState<ChatMsg | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [screen, setScreen] = useState({ width: 0, height: 0 });
  const [asked, setAsked] = useState(false);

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
  const typed = useRef(0);
  const faded = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Read after the answer lands, when the render's own `kb` is a snapshot of before. */
  const keysUp = useRef(false);
  keysUp.current = !!kb;

  // The cache holds the person as the inbox named them; a cold link asks the
  // profile door once and keeps the handle if that person is gone.
  const cached = useMemo<ChatPerson | null>(() => {
    const hit = Object.values(store.persons).find(p => p.username === handle);
    return hit || null;
  }, [store.persons, handle]);
  const [ghost, setGhost] = useState<ChatPerson | null>(null);
  const person = cached || ghost;

  useEffect(() => {
    if (!handle || cached) return undefined;
    let live = true;
    void findPerson(handle).then(row => { if (live && !row) setAsked(true); setGhost(row); });
    return () => { live = false; };
  }, [handle, cached]);

  useEffect(() => {
    if (!meId) return;
    startChat(meId);
    void loadFeatureLock();
  }, [meId]);

  const state = person ? store.threads[person.id] : undefined;
  const rows = useMemo<ChatMsg[]>(() => (state?.rows || []).slice().sort((a, b) => a.ts - b.ts), [state?.rows]);
  const paging = state?.paging;
  const opening = !!person && !paging?.loaded;

  // Opening a thread is the read receipt, and the server decides how far it reaches.
  useEffect(() => {
    if (!meId || !person) return;
    void loadThread(meId, person);
    void markThreadRead(meId, person);
  }, [meId, person?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The socket is the fast wire where a proxy carries the upgrade. The session
  // cookie cannot be attached to a React Native socket, so on some platforms it
  // never opens — and the poll underneath it is the reason the thread still moves.
  useEffect(() => {
    if (!person || !meId) return undefined;
    let stopped = false;
    let socket: WebSocket | null = null;
    let attempts = 0;
    let again: ReturnType<typeof setTimeout> | null = null;

    const showTyping = () => {
      setTyping(true);
      if (faded.current) clearTimeout(faded.current);
      faded.current = setTimeout(() => setTyping(false), 3000);
    };

    const connect = () => {
      if (stopped || socket) return;
      const ws = new WebSocket(`${API_BASE.replace(/^http/, 'ws')}/ws/chat/${person.username}/`);
      socket = ws;
      wire.current = ws;
      ws.onmessage = ev => {
        let data: { kind?: string; message?: unknown; state?: 'delivered' | 'read'; kinds?: Record<string, unknown> };
        try {
          data = JSON.parse(String(ev.data));
        } catch { return; }
        if (data.kind === 'message') ingest(meId, person.id, data.message);
        else if (data.kind === 'typing') showTyping();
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
      if (faded.current) clearTimeout(faded.current);
      if (socket) { socket.onclose = null; socket.close(); }
      wire.current = null;
    };
  }, [person?.id, meId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The poll is the last of the wires and runs only while the live one is not
  // holding the thread, so a quiet conversation costs a page now and then.
  useEffect(() => {
    if (!meId || !person) return undefined;
    const tick = () => {
      if (AppState.currentState !== 'active') return;
      if (wire.current) return;
      void loadThread(meId, person, { refresh: true });
    };
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [meId, person?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!body || !person || flying.current) return;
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
    const sent = sendText(meId, person, body, { promo: params.promo, replyTo });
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
    typed.current = Date.now();
    const ws = wire.current;
    if (ws && ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify({ type: 'typing' })); return; }
    if (person) void doors.typing(person.username).catch(() => {});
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
    if (person) void reactMessage(person.id, row.id, kind);
  }, [person]);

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
          <View style={styles.headerId}>
            {person && <ChatAvatar person={person} size={38} />}
            <View style={styles.headerCopy}>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.headerName, { color: theme.ink }]}>
                {(person?.name || handle)}
                {person?.verified ? ' ✓' : ''}
              </Text>
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.headerHandle, { color: theme.muted }]}>
                @{person?.username || handle}
              </Text>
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
                onPress={() => person && void loadThread(meId, person, { refresh: true })}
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
                  if (!person) return;
                  paged.current = true;
                  void loadOlder(meId, person);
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
            person && (
              <View style={styles.intro}>
                <ChatAvatar person={person} size={76} />
                <Text allowFontScaling={false} style={[styles.introName, { color: theme.ink }]}>
                  {person.name}
                  {person.verified ? ' ✓' : ''}
                </Text>
                <Text allowFontScaling={false} style={[styles.introHandle, { color: theme.muted }]}>@{person.username}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { if (chatOff) { showToast(t('off_messages')); return; } void sendText(meId, person, '👋', { promo: params.promo }); }}
                  style={[styles.wave, { borderColor: theme.line, backgroundColor: theme.paper }]}
                >
                  <Text allowFontScaling={false} style={{ color: theme.ink, fontSize: 14, fontWeight: '700' }}>
                    {'👋'} {t('sayHi')}
                  </Text>
                </Pressable>
              </View>
            )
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
                    other={person as ChatPerson}
                    onReply={answerRow}
                    onMenu={openMenu}
                    onReact={reactRow}
                  />
                )
            ))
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
                  {t('replyingTo')} {replyTo.from === meId ? t('you') : person?.name || replyTo.name}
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
              // The return key sends here. The site leaves that key as a line break on a
              // touch screen and puts the sending in its arrow button; on the phone the
              // key is the one already under the thumb at the end of a sentence, so it
              // answers for the send and the arrow beside it does the same.
              submitBehavior="submit"
              returnKeyType="send"
              onSubmitEditing={() => void submit()}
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

        {typing && (
          <View style={[styles.typing, { backgroundColor: theme.paper }]}>
            <Dot delay={0} />
            <Dot delay={180} />
            <Dot delay={360} />
            <Text allowFontScaling={false} style={[styles.typingText, { color: theme.muted }]}>{t('typing')}</Text>
          </View>
        )}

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
          onRetract={() => { if (person) void retractText(person.id, menuRow.id).then(ok => { if (ok) showToast(t('messageDeletedToast')); }); }}
          onReact={kind => { if (person) void reactMessage(person.id, menuRow.id, kind); }}
        />
      )}

      {editing && person && (
        <ChatEditSheet
          row={editing}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            const ok = await editText(meId, person.id, editing.id, body);
            if (ok) setEditing(null);
            return ok;
          }}
        />
      )}
      {/* The pill clears the composer it sits above. It hangs off the same padded band,
          so the keys need no mention here. */}
      <ChatToast offset={COMPOSE} />
      {asked && !person && (
        <View style={styles.missing}>
          <Text allowFontScaling={false} style={{ color: theme.ink, fontSize: 14 }}>{t('noUser')}</Text>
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
  typing: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 16, paddingBottom: 8, flexShrink: 0 },
  typingText: { fontSize: 12, marginLeft: 4 },
  missing: { position: 'absolute', left: 12, right: 12, top: 70, alignItems: 'center' },
});
