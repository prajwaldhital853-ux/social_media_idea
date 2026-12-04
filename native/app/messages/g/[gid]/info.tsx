import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import ChatAvatar from '../../../../components/chat/Avatar';
import ChatGroupAvatar from '../../../../components/chat/GroupAvatar';
import ChatGroupComposer from '../../../../components/chat/GroupComposer';
import ChatGroupTransferSheet from '../../../../components/chat/GroupTransferSheet';
import ChatToast from '../../../../components/chat/Toast';
import { useApp } from '../../../../lib/AppContext';
import { useConfirm } from '../../../../lib/ConfirmHost';
import { roomKey } from '../../../../lib/chat';
import type { ChatPerson } from '../../../../lib/chat';
import {
  groupDelete, groupLeave, groupRemove, readGroup, showToast, useChatStore,
} from '../../../../lib/chatStore';

/**
 * The room's own page, door for door with `app/messages/g/[gid]/info/page.tsx`: who is
 * inside, who runs it, and the one action this seat is allowed to take.
 *
 * The crowd is drawn from the room rather than from the inbox, because a list copied from
 * a card is two faces deep. Reading it is the page's own first ask, and a room that answers
 * with nothing says so plainly instead of holding up an empty member list.
 *
 * Admin and member see different doors, and neither is hidden behind a long press: only
 * the admin is offered add, drop and hand-over, and everybody else is offered the way out.
 */
export default function GroupInfoScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ gid: string }>();
  const { me, t, theme } = useApp();
  const confirm = useConfirm();
  const store = useChatStore();
  const meId = me ? String(me.id) : '';
  const roomId = String(params.gid || '');

  const [adding, setAdding] = useState(false);
  const [handing, setHanding] = useState(false);
  const [missing, setMissing] = useState(false);
  const asked = useRef('');

  const group = roomId ? store.groups[roomKey(roomId)] : undefined;

  // One read per room. The thread came here from a page that already holds the crowd, so
  // the ask is only there to make sure a cold link into the route still knows its members.
  useEffect(() => {
    if (!meId || !roomId || asked.current === roomId) return;
    asked.current = roomId;
    void readGroup(meId, roomId).then(row => { if (!row) setMissing(true); });
  }, [meId, roomId]);

  // The admin stands at the head, then the names in order, so the page answers the
  // question it is opened with before it answers any other.
  const crowd = useMemo<ChatPerson[]>(() => {
    if (!group) return [];
    const list = (group.members?.length ? group.members : group.faces || []).filter(Boolean);
    return [...list].sort((a, b) => {
      if (a.id === group.admin) return -1;
      if (b.id === group.admin) return 1;
      return a.name.localeCompare(b.name);
    });
  }, [group]);

  const isAdmin = !!group && !!meId && group.admin === meId;
  const total = group?.count || crowd.length;

  // Every answer arrives as a question first: a row leaving the list is not something a
  // thumb should do by accident, and a native dialog would be the phone's own window.
  const drop = (member: ChatPerson) => confirm.ask(
    t('groupRemoveAsk'),
    () => {
      void groupRemove(meId, roomId, member.id).then(ok => {
        if (ok) showToast(t('groupRemovedOk'));
      });
    },
    insets.bottom + 16,
  );

  const leave = () => confirm.ask(
    t('leaveAsk'),
    () => {
      void groupLeave(meId, roomId).then(ok => {
        if (!ok) return;
        showToast(t('leftGroup'));
        // The room is gone for this seat, so the thread under this page goes with it:
        // dismissing to the inbox rather than stepping back leaves no dead page in the stack.
        router.dismissTo('/messages');
      });
    },
    insets.bottom + 16,
  );

  // Ending the room is a wider ask than walking out: the words, the crowd and every other
  // member's row go with it, so the asking says that before the button is let through.
  const wipe = () => confirm.ask(
    t('deleteGroupAsk'),
    () => {
      void groupDelete(meId, roomId).then(ok => {
        if (!ok) return;
        showToast(t('groupDeleted'));
        router.dismissTo('/messages');
      });
    },
    insets.bottom + 16,
  );

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.paper }]} edges={['top', 'bottom']}>
      <View style={styles.head}>
        <Pressable
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/messages'); }}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={22} color={theme.ink} />
        </Pressable>
        <Text allowFontScaling={false} style={[styles.headTitle, { color: theme.ink }]}>{t('groupInfo')}</Text>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="always"
      >
        {!group && (
          <View style={styles.gone}>
            <View style={[styles.goneIcon, { backgroundColor: theme.tint }]}>
              <Ionicons name="people-outline" size={30} color={theme.muted} />
            </View>
            <Text allowFontScaling={false} style={[styles.goneText, { color: theme.ink }]}>
              {missing ? t('groupGone') : t('loading')}
            </Text>
          </View>
        )}

        {!!group && (
          <>
            <View style={[styles.card, { borderColor: theme.line, backgroundColor: theme.paper }]}>
              <ChatGroupAvatar group={group} size={64} />
              <View style={styles.cardCopy}>
                <Text allowFontScaling={false} style={[styles.cardName, { color: theme.ink }]}>
                  {group.name || t('groupUntitled')}
                </Text>
                <Text allowFontScaling={false} style={[styles.cardSub, { color: theme.muted }]}>
                  {t('groupMembersN', { n: String(total) })}
                </Text>
              </View>
            </View>

            {isAdmin && (
              <Text allowFontScaling={false} style={[styles.note, { color: theme.muted }]}>
                {t('groupYouAdmin')}
              </Text>
            )}

            <Text allowFontScaling={false} style={[styles.section, { color: theme.muted }]}>{t('members')}</Text>

            {crowd.map(member => (
              <View key={member.id} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/u/${member.username}`)}
                  style={({ pressed }) => [styles.open, pressed && { backgroundColor: theme.tint }]}
                >
                  <ChatAvatar person={member} size={44} />
                  <View style={styles.meta}>
                    <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: theme.ink }]}>
                      {member.name}
                      {member.verified ? ' ✓' : ''}
                    </Text>
                    <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowHandle, { color: theme.muted }]}>
                      @{member.username}
                    </Text>
                  </View>
                  {member.id === group.admin && (
                    <View style={[styles.chip, { backgroundColor: theme.brandTint }]}>
                      <Text allowFontScaling={false} style={[styles.chipText, { color: theme.brand }]}>
                        {t('groupAdminIs')}
                      </Text>
                    </View>
                  )}
                </Pressable>
                {isAdmin && member.id !== meId && (
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    onPress={() => drop(member)}
                    style={({ pressed }) => [styles.drop, { borderColor: theme.line }, pressed && { backgroundColor: theme.tint }]}
                  >
                    <Text allowFontScaling={false} style={[styles.dropText, { color: theme.muted }]}>{t('remove')}</Text>
                  </Pressable>
                )}
              </View>
            ))}

            {/* `.group-acts`: the doors sit under the crowd they belong to, in the plain
                list-row face the site gives them. Leave is the red one, because it is the
                only ask here that cannot be taken back by the page. */}
            <View style={styles.acts}>
              {isAdmin ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setAdding(true)}
                    style={({ pressed }) => [styles.act, pressed && { backgroundColor: theme.tint }]}
                  >
                    <Ionicons name="people" size={19} color={theme.muted} />
                    <Text allowFontScaling={false} style={[styles.actText, { color: theme.ink }]}>{t('addPeople')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setHanding(true)}
                    style={({ pressed }) => [styles.act, pressed && { backgroundColor: theme.tint }]}
                  >
                    <Ionicons name="shield-checkmark-outline" size={19} color={theme.muted} />
                    <Text allowFontScaling={false} style={[styles.actText, { color: theme.ink }]}>{t('transferAdmin')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={wipe}
                    style={({ pressed }) => [styles.act, pressed && { backgroundColor: theme.tint }]}
                  >
                    <Ionicons name="close-circle-outline" size={19} color={theme.red} />
                    <Text allowFontScaling={false} style={[styles.actText, { color: theme.red }]}>{t('deleteGroup')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={leave}
                    style={({ pressed }) => [styles.act, pressed && { backgroundColor: theme.tint }]}
                  >
                    <Ionicons name="exit-outline" size={19} color={theme.muted} />
                    <Text allowFontScaling={false} style={[styles.actText, { color: theme.ink }]}>{t('leaveGroup')}</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  onPress={leave}
                  style={({ pressed }) => [styles.act, pressed && { backgroundColor: theme.tint }]}
                >
                  <Ionicons name="exit-outline" size={19} color={theme.red} />
                  <Text allowFontScaling={false} style={[styles.actText, { color: theme.red }]}>{t('leaveGroup')}</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </ScrollView>

      {adding && (
        <ChatGroupComposer
          mode="add"
          roomId={roomId}
          exclude={[...crowd.map(m => m.id), meId]}
          meId={meId}
          onClose={() => setAdding(false)}
        />
      )}
      {handing && (
        <ChatGroupTransferSheet
          members={crowd}
          roomId={roomId}
          meId={meId}
          onClose={() => setHanding(false)}
        />
      )}
      <ChatToast offset={16} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  // A screen header that is not the shared bar owns its own safe-area room, or the phone
  // paints its clock across the back arrow.
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    flexShrink: 0,
  },
  back: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  headTitle: { fontSize: 16, fontWeight: '800', flex: 1 },
  body: { flex: 1 },
  list: { padding: 16, paddingTop: 6, paddingBottom: 28 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 18,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cardCopy: { flex: 1, minWidth: 0, gap: 3 },
  cardName: { fontSize: 20, fontWeight: '800' },
  cardSub: { fontSize: 13 },
  note: { fontSize: 12.5, marginTop: 12, marginHorizontal: 2 },
  section: {
    marginTop: 14,
    marginHorizontal: 8,
    marginBottom: 2,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  open: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  rowName: { fontSize: 14, fontWeight: '700' },
  rowHandle: { fontSize: 12 },
  chip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, flexShrink: 0 },
  chipText: { fontSize: 11.5, fontWeight: '700' },
  drop: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  dropText: { fontSize: 12.5, fontWeight: '600' },
  acts: { marginTop: 14, gap: 2 },
  act: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 12, borderRadius: 12 },
  actText: { fontSize: 14.5, fontWeight: '600', flex: 1 },
  gone: { alignItems: 'center', gap: 12, paddingVertical: 60 },
  goneIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  goneText: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
});
