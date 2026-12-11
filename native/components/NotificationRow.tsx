import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Avatar from './Avatar';
import Icon, { type IconName } from './Icon';
import VerifiedBadge from './VerifiedBadge';
import { useApp } from '../lib/AppContext';
import { ago } from '../lib/feed';
import { answerAsk, askFrom, cellFor, tapFollow, useGraphCell } from '../lib/graph';
import { markRead } from '../lib/notifications';
import type { Theme } from '../lib/theme';
import type { Note, NoteKind } from '../lib/notifications';

/**
 * One activity row, in the shapes app/globals.css gives `.notif-row`: a 44 disc that
 * is the actor's face with the kind pinned on its corner, or the kind alone when the
 * bell was not rung by a person, then the sentence with the name in front of it.
 *
 * The row is not one button. A follow bell also carries a follow-back pill, and a
 * touch that means "open it" must not be the same touch that means "follow them".
 */

// NOTIF_ICON in the site's lib/icons.tsx, as the glyph names this app draws with.
const GLYPH: Record<NoteKind, IconName> = {
  follow: 'users',
  reaction: 'heart',
  comment: 'comment',
  message: 'msg',
  coins: 'coin',
  promotion: 'chart',
  warning: 'flag',
  system: 'shield',
  // A room's own bells: the crowd, the door it took away, the seat it handed over.
  group_added: 'users',
  group_removed: 'logout',
  group_admin: 'shield',
  group_deleted: 'x',
};

/** `.notif-icon.kind-*`: the tint and the ink every kind is painted in. */
const kindInk = (kind: NoteKind, theme: Theme) => {
  if (kind === 'follow' || kind === 'promotion' || kind === 'group_admin') return { bg: theme.brandTint, fg: theme.brand };
  if (kind === 'reaction' || kind === 'warning') return { bg: `${theme.red}1A`, fg: theme.red };
  if (kind === 'comment' || kind === 'coins') return { bg: theme.amberTint, fg: theme.amberInk };
  // A room speaks in the brand green the chat already wears; the door it shut does not.
  if (kind === 'message' || kind === 'group_added') return { bg: `${theme.green}1F`, fg: theme.green };
  return { bg: theme.tint, fg: theme.muted };
};

export default function NotificationRow({
  note,
  onOpen,
  onToast,
}: {
  note: Note;
  onOpen: (note: Note) => void;
  onToast: (message: string) => void;
}) {
  const { me, lang, theme, t } = useApp();
  const actor = note.actor;
  const asked = note.kind === 'follow' && !!actor && !!me && actor.username !== me.username;
  useGraphCell(asked && actor ? actor.username : '');
  // The row answers the ask that is actually standing, in the same order the site's row
  // uses: confirm or delete it here, and only once it is settled does a follow pill
  // appear in its place.
  const askId = asked ? askFrom(actor!.username) : undefined;
  const state = asked ? cellFor(actor!.username)?.follow || 'none' : 'none';
  const ink = kindInk(note.kind, theme);

  const answer = (yes: boolean) => {
    void answerAsk(actor!.username, askId as number, yes, onToast).then((done) => {
      if (done) void markRead(note.id);
    });
  };

  return (
    <View style={[st.row, !note.read ? { backgroundColor: theme.brandTint } : null]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('notifications')}
        onPress={() => onOpen(note)}
        style={({ pressed }) => [st.open, pressed ? { opacity: 0.85 } : null]}
      >
        <View style={[st.icon, { backgroundColor: ink.bg }]}>
          {actor ? (
            <>
              <Avatar person={{ id: actor.id, name: actor.name, username: actor.username, avatar: actor.avatar }} size={44} />
              <View style={[st.glyph, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                <Icon name={GLYPH[note.kind]} size={11} color={theme.brand} />
              </View>
            </>
          ) : (
            <Icon name={GLYPH[note.kind]} size={20} color={ink.fg} />
          )}
        </View>
        <View style={st.main}>
          <View style={st.flow}>
            {actor ? <Text allowFontScaling={false} style={[st.name, { color: theme.ink }]}>{actor.name}</Text> : null}
            {actor?.verified ? <VerifiedBadge size={13} /> : null}
            <Text allowFontScaling={false} numberOfLines={3} style={[st.text, { color: theme.ink }]}>
              {actor ? ' ' : ''}{note.text}
            </Text>
          </View>
          <Text
            allowFontScaling={false}
            style={[st.time, { color: note.read ? theme.muted : theme.brand }, note.read ? null : { fontWeight: '700' }]}
          >
            {ago(note.ts, lang)}
          </Text>
        </View>
      </Pressable>
      {asked && askId ? (
        <View style={st.askActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('confirm')}
            onPress={() => answer(true)}
            style={[st.ask, { backgroundColor: theme.brand }]}
          >
            <Text allowFontScaling={false} style={[st.askText, { color: theme.onBrand }]}>{t('confirm')}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('delete')}
            onPress={() => answer(false)}
            style={[st.ask, st.askGhost, { borderColor: theme.line }]}
          >
            <Text allowFontScaling={false} style={[st.askText, st.askGhostText, { color: theme.ink }]}>{t('delete')}</Text>
          </Pressable>
        </View>
      ) : asked && (
        <Pressable
          accessibilityRole="button"
          onPress={() => void tapFollow(actor!.username, onToast)}
          style={[st.follow, state === 'none'
            ? { backgroundColor: theme.brand }
            : { backgroundColor: theme.surface, borderColor: theme.line }]}
        >
          <Text
            allowFontScaling={false}
            style={[st.followText, state === 'none' ? { color: theme.onBrand } : { color: state === 'pending' ? theme.muted : theme.ink }]}
          >
            {state === 'following' ? t('unfollow') : state === 'pending' ? t('requested') : t('followBack')}
          </Text>
        </Pressable>
      )}
      {!note.read && <View style={[st.dot, { backgroundColor: theme.brand }]} accessibilityLabel={t('unread')} />}
    </View>
  );
}

const st = StyleSheet.create({
  // .notif-row: 3 above the line, 12 to the edge, 10 between the disc and the words.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 3,
  },
  open: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, minWidth: 0 },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  // .notif-icon-badge: a 20 disc of the page's own paper, tipped to the corner.
  glyph: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  main: { flex: 1, gap: 2, minWidth: 0 },
  flow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  name: { fontSize: 14, lineHeight: 20, fontWeight: '800' },
  text: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  time: { fontSize: 12 },
  follow: {
    flexShrink: 0,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  followText: { fontSize: 12.5, fontWeight: '700' },
  // `.request-actions`: the two answers a standing ask deserves, in the sizes the
  // followers page already uses for the same pair.
  askActions: { flexDirection: 'row', gap: 7, flexShrink: 0 },
  ask: {
    flexShrink: 0,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  askGhost: { backgroundColor: 'transparent' },
  askText: { fontSize: 12, fontWeight: '700' },
  askGhostText: { fontWeight: '600' },
  dot: { width: 10, height: 10, borderRadius: 5, flexShrink: 0 },
});
