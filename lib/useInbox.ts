'use client';

import { useMemo, useRef } from 'react';
import { useApp } from './AppContext';
import { inboxListDef, rangAtTs, useList } from './lists';
import { Conversation, Group, Message, User } from './types';

/** The row shape lives with the rest of the domain, and the screens read it from here. */
export type { Conversation };

/**
 * The inbox the messages screen and the top-bar popover both need: one row per
 * thread, newest activity first, and below them the people you follow but have
 * never written to — the band that starts a chat. A thread someone just wrote
 * in therefore sits at the head of the column on both ends of the conversation,
 * so nobody scrolls past a wall of names to find the message. The band is
 * one-way — following someone puts them in your inbox; their inbox only learns
 * of you when you send a message or they follow you back — and its newest follow
 * leads it.
 *
 * A room is a row of its own, not a row about a person: the server answers it
 * with a `group` instead of a `user`, and it is filed under `g<id>` so a room
 * cannot be mistaken for the member who happens to carry the same number.
 */
export function useInbox(enabled = true): {
  conversations: Conversation[];
  inbox: ReturnType<typeof useList>;
  /** Whose inbox this is, held across a render where the cache lost the self row. */
  selfId: string;
} {
  const { db, me, followedIds, serverMode } = useApp();

  // The self row is read out of a cache that every background re-build replaces,
  // and one render without it is enough to empty this column: the rows trade
  // places with a three-row skeleton, the page shortens, and the window clamps
  // itself back to the top under the reader. So the id this screen has already
  // answered for is held across a blink, and only a sign-out that really ends the
  // seat takes the column down. The inbox is the caller's own on the server, so a
  // held id can never read another member's threads.
  const held = useRef('');
  if (me?.id) held.current = me.id;
  const selfId = me?.id || (db.meId ? held.current : '');

  const inbox = useList(
    'inbox',
    inboxListDef(selfId),
    undefined,
    serverMode && !!selfId && enabled,
  );

  const conversations = useMemo<Conversation[]>(() => {
    if (!selfId) return [];
    // When the follow happened is the only moment a suggested row has, so the
    // band is ordered by it: the person followed a second ago leads the section.
    const followedAt = new Map<string, number>();
    for (const edge of db.follows) {
      if (edge.follower !== selfId || edge.status === 'pending') continue;
      if ((followedAt.get(edge.following) ?? 0) < edge.ts) followedAt.set(edge.following, edge.ts);
    }
    const byFollow = (a: Conversation, b: Conversation) =>
      (followedAt.get(b.other?.id ?? '') ?? 0) - (followedAt.get(a.other?.id ?? '') ?? 0)
      || a.title.localeCompare(b.title);

    // One shape for both builds, so the row, the search and the tap never have to
    // ask which end of the conversation they are looking at.
    const roomRow = (group: Group, last: Message | null, other: User | null, unread: number): Conversation => ({
      key: `g${group.id}`,
      href: `/messages/g/${group.id}`,
      title: group.name,
      handle: '',
      group,
      other,
      last,
      unread,
    });
    const personRow = (other: User, last: Message | null, unread: number, suggested = false): Conversation => ({
      key: other.id,
      href: `/messages/${other.username}`,
      title: other.name,
      handle: other.username,
      other,
      last,
      unread,
      suggested,
    });

    if (serverMode) {
      // The server picks and orders the threads; the cache only supplies the
      // last message of each row and the unread count that rode in with it.
      const last = new Map<string, Message>();
      for (const m of db.messages) {
        if (m.room) continue;
        if (m.from !== selfId && m.to !== selfId) continue;
        const otherId = m.from === selfId ? m.to : m.from;
        const current = last.get(otherId);
        if (!current || m.ts >= current.ts) last.set(otherId, m);
      }
      // A room's words are filed under the room, and a room is not a person, so
      // the pair's map above cannot answer for it.
      const inRoom = new Map<string, Message>();
      for (const m of db.messages) {
        if (!m.room) continue;
        const current = inRoom.get(m.room);
        if (!current || m.ts >= current.ts) inRoom.set(m.room, m);
      }
      const talked = new Set(inbox.ids);
      // The server's list already left blocked pairs and threads I deleted out;
      // the band has to agree with it, or a followed person the server skipped
      // would resurface as a suggestion beside the threads.
      const hidden = new Set(db.hiddenConversations || []);
      const blocked = new Set(db.blocks || []);
      // The place the server gave each row, kept as the last tie-break so a
      // re-render cannot shuffle equal moments.
      const order = new Map(inbox.ids.map((id, i) => [id, i]));
      const rows = inbox.ids
        .map(key => {
          if (key.startsWith('g')) {
            const group = (db.groups || []).find(g => `g${g.id}` === key);
            if (!group) return null;
            // A room's words are filed under the room, not under the row's `g`
            // key, and a room is not a person — the pair's map above cannot
            // answer for either half of it.
            const message = inRoom.get(group.id) || null;
            const admin = group.admin ? db.users.find(u => u.id === group.admin) || null : null;
            return roomRow(group, message, admin, message?.unread ?? 0);
          }
          const other = db.users.find(u => u.id === key);
          return other ? personRow(other, last.get(key) || null, last.get(key)?.unread ?? 0) : null;
        })
        .filter((c): c is Conversation => !!c)
        // Newest activity decides who sits at the head, and the cache already
        // holds that moment for every row the column read — the inbox card
        // carries its last message. Waiting for the server's order instead means
        // a thread only moves when something re-pulls it, and the one wire that
        // always lands a message first, the bell, adds the row before that pull
        // finishes. So a row with no moment yet is a thread that just appeared:
        // it takes the head, which is exactly what a new message is.
        //
        // A bell is a moment of its own. The word that arrived a second ago is
        // already in the tray while the column's re-read is still on the wire, and
        // a thread whose last known message is from yesterday would otherwise sit
        // under the pile until that read answers.
        .sort((a, b) => {
          if (!!a.last !== !!b.last) return a.last ? 1 : -1;
          const spoke = (c: Conversation) => Math.max(c.last?.ts ?? 0, rangAtTs(c.key));
          return spoke(b) - spoke(a)
            || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);
        });
      const fresh = inbox.loaded
        ? followedIds()
            .filter(id => !talked.has(id) && !hidden.has(id) && !blocked.has(id))
            .map(id => db.users.find(u => u.id === id))
            .filter((u): u is User => !!u)
            .map(other => personRow(other, null, 0, true))
            .sort(byFollow)
        : [];
      return [...rows, ...fresh];
    }
    const byOther = new Map<string, Message[]>();
    for (const m of db.messages) {
      if (m.room) continue;
      if (m.from !== selfId && m.to !== selfId) continue;
      const otherId = m.from === selfId ? m.to : m.from;
      const list = byOther.get(otherId) || [];
      list.push(m);
      byOther.set(otherId, list);
    }
    const out: Conversation[] = [];
    const hiddenIds = new Set(db.hiddenConversations || []);
    byOther.forEach((msgs, otherId) => {
      const other = db.users.find(u => u.id === otherId);
      if (!other) return;
      if ((db.blocks || []).includes(otherId)) return;
      msgs.sort((a, b) => a.ts - b.ts);
      out.push(personRow(other, msgs[msgs.length - 1], msgs.filter(m => m.to === selfId && !m.read).length));
    });
    for (const id of followedIds()) {
      // A thread deleted on this device is not a suggestion waiting to be read
      // again: the band stays quiet until a message actually crosses.
      if (byOther.has(id) || hiddenIds.has(id)) continue;
      const other = db.users.find(u => u.id === id);
      if (other) out.push(personRow(other, null, 0, true));
    }
    // A demo build holds its rooms in the same cache the server fills, so the
    // column reads them from there rather than going quiet about them.
    for (const group of db.groups || []) {
      const msgs = db.messages.filter(m => m.room === group.id).sort((a, b) => a.ts - b.ts);
      out.push(roomRow(group, msgs.length ? msgs[msgs.length - 1] : null, null,
        msgs.filter(m => m.from !== selfId && !m.read).length));
    }
    // One order for both builds: threads by activity at the head, then the band,
    // newest follow first.
    const threads = out.filter(c => !c.suggested)
      .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0) || a.title.localeCompare(b.title));
    return [...threads, ...out.filter(c => c.suggested).sort(byFollow)];
  }, [db.messages, db.users, db.groups, db.follows, db.blocks, db.hiddenConversations, selfId, inbox.ids, serverMode]);

  return { conversations, inbox, selfId };
}
