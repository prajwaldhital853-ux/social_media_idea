import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView,
  Pressable, RefreshControl, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { BOTTOM_BAR, BottomNav } from '../../components/Chrome';
import ChatInboxRow from '../../components/chat/InboxRow';
import ChatGroupComposer from '../../components/chat/GroupComposer';
import ChatPeopleSheet from '../../components/chat/PeopleSheet';
import ChatToast from '../../components/chat/Toast';
import { useApp } from '../../lib/AppContext';
import { ON_BRAND } from '../../lib/chat';
import {
  groupHide, hideConversation, loadFeatureLock, loadInbox, loadInboxMore, noticeArrived,
  openNoticeStream, pullBadge, showToast, startChat, useChatStore,
} from '../../lib/chatStore';
import type { InboxRow } from '../../lib/chatStore';

/**
 * The inbox, same column the site paints at /messages: a title that counts what is
 * unread, one search box, the threads by their last word, and a short band of people
 * followed but never written to under them. A thread deleted here leaves the list at
 * once and stays out until that person answers.
 */
export default function MessagesInbox() {
  const router = useRouter();
  const { me, t, theme } = useApp();
  const store = useChatStore();
  const [q, setQ] = useState('');
  const [picker, setPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState(false);
  const meId = me ? String(me.id) : '';

  // The last time this column was read, so an arrival that follows a cold open by a
  // heartbeat does not ask the same question twice.
  const pulledAt = useRef(Date.now());
  const column = useRef<FlatList<InboxRow>>(null);

  /**
   * The column read again from its head: what releasing a pull means, and what a tap on
   * the Chat tab the reader is already standing on means. The lift is not animated
   * because the site's own refresh is not — the newest thread is simply what is up.
   */
  const reload = useCallback(async () => {
    column.current?.scrollToOffset({ offset: 0, animated: false });
    pulledAt.current = Date.now();
    setFresh(true);
    await loadInbox(meId, { refresh: true });
    void pullBadge();
    setFresh(false);
  }, [meId]);

  useEffect(() => {
    if (!meId) return;
    startChat(meId);
    void loadFeatureLock();
    pulledAt.current = Date.now();
    void loadInbox(meId);
  }, [meId]);

  // Every arrival at the inbox is a fresh reading, the way the site re-pulls the list
  // when the route is entered: a message that landed while the reader stood in a thread
  // belongs at the head of this column the moment they walk back out.
  useFocusEffect(useCallback(() => {
    if (!meId || Date.now() - pulledAt.current < 1500) return;
    pulledAt.current = Date.now();
    void loadInbox(meId, { refresh: true });
    void pullBadge();
  }, [meId]));

  // The badge is asked for once here; the beat it keeps itself fresh on belongs to
  // the chrome, which is mounted on every screen that wears one.
  useEffect(() => {
    if (!meId) return;
    void pullBadge();
  }, [meId]);

  // The column's own live line, held for exactly as long as the reader is standing at
  // it. A bell that lands here asks for the list again on the spot, which is what makes
  // a thread move to the head as fast as the chat already showed it, rather than on the
  // badge's next beat. The beat stays as the fallback for a hop that will not stream.
  useEffect(() => {
    if (!meId) return undefined;
    return openNoticeStream({ bell: noticeArrived });
  }, [meId]);

  const { rows, paging } = store.inbox;
  const needle = q.trim().toLowerCase();
  // A room is searched by its own name: it has no handle, and the crowd behind it is not
  // something the reader types a word of.
  const shown = useMemo(() => rows.filter(row => {
    if (!needle) return true;
    if (row.group) return row.group.name.toLowerCase().includes(needle);
    return !!row.person
      && (row.person.name.toLowerCase().includes(needle)
        || row.person.username.toLowerCase().includes(needle));
  }), [rows, needle]);
  const threads = shown.filter(row => !row.suggested);
  const band = shown.filter(row => row.suggested).slice(0, 6);
  const totalUnread = rows.reduce((n, row) => n + row.unread, 0);

  const openThread = (username: string) => router.push(`/messages/${username}`);
  const openRoom = (gid: string) => router.push(`/messages/g/${gid}`);
  // A pair's thread and a room both leave the column the same way, through different
  // doors: one hides a conversation between two, the other hides a crowd's row from one
  // inbox. Either way a sentence sent afterwards puts the row back.
  const drop = async (row: InboxRow) => {
    if (row.group) {
      if (await groupHide(meId, row.group.id)) showToast(t('chatDeleted'));
      return;
    }
    if (!row.person) return;
    if (await hideConversation(meId, row.person)) showToast(t('chatDeleted'));
  };

  return (
    // The thread's rule, and the site's: the column is kept inside the band the phone
    // leaves visible, so the row being typed rides up above the keys at its own height
    // instead of being pushed by a strip added underneath. The tab rail that shares this
    // window is the one thing that steps out of the band while the keys are up, which is
    // what the site's `.mobile-nav.kb-hide` does.
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.paper }]}
      behavior="padding"
      keyboardVerticalOffset={0}
    >
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.head}>
          {router.canGoBack() && (
            <Pressable
              hitSlop={8}
              accessibilityLabel={t('back')}
              onPress={() => router.back()}
              style={styles.back}
            >
              <Ionicons name="chevron-back" size={20} color={theme.ink} />
            </Pressable>
          )}
          <View style={styles.headCopy}>
            <Text allowFontScaling={false} style={[styles.title, { color: theme.ink }]}>{t('messages')}</Text>
            <Text allowFontScaling={false} style={[styles.sub, { color: theme.muted }]}>
              {totalUnread > 0 ? `${totalUnread} ${t('unread')}` : t('inbox')}
            </Text>
          </View>
        </View>

        {store.messagesOff && (
          <View style={[styles.offNote, { borderColor: theme.line, backgroundColor: theme.surface }]}>
            <Text allowFontScaling={false} style={{ color: theme.muted, fontSize: 13 }}>{t('off_messages')}</Text>
          </View>
        )}

        {!meId ? (
          <View style={[styles.empty, styles.grow]}>
            <View style={[styles.emptyIcon, { backgroundColor: theme.brandTint }]}>
              <Ionicons name="chatbubbles" size={34} color={theme.brand} />
            </View>
            <Text allowFontScaling={false} style={[styles.emptyTitle, { color: theme.ink }]}>{t('needLogin')}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/')}
              style={[styles.cta, { backgroundColor: theme.brand }]}
            >
              <Text allowFontScaling={false} style={styles.ctaText}>{t('signIn')}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.toolbar}>
              <View style={[styles.search, { backgroundColor: theme.surface }]}>
                <Ionicons name="search" size={16} color={theme.muted} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder={t('searchPeople')}
                  placeholderTextColor={theme.muted}
                  style={[styles.searchInput, { color: theme.ink }]}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('newMessage')}
                onPress={() => setPicker(true)}
                style={[styles.newChat, { backgroundColor: theme.surface }]}
              >
                <Ionicons name="create-outline" size={17} color={theme.ink} />
              </Pressable>
            </View>

            <FlatList
              ref={column}
              data={threads}
              keyExtractor={row => row.key}
              style={styles.scroll}
              contentContainerStyle={styles.list}
              renderItem={({ item }) => (
                <ChatInboxRow
                  row={item}
                  onOpen={openThread}
                  onOpenRoom={openRoom}
                  onDelete={() => void drop(item)}
                />
              )}
              ListEmptyComponent={(
                paging.error ? (
                  <View style={styles.empty}>
                    <Text allowFontScaling={false} style={[styles.emptyTitle, { color: theme.ink }]}>{t('listFailed')}</Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void loadInbox(meId, { refresh: true })}
                      style={[styles.cta, { backgroundColor: theme.brand }]}
                    >
                      <Text allowFontScaling={false} style={styles.ctaText}>{t('retry')}</Text>
                    </Pressable>
                  </View>
                ) : !paging.loaded ? (
                  <View style={styles.skeletons}>
                    {[0, 1, 2].map(i => (
                      <View key={i} style={styles.skeleton}>
                        <View style={[styles.skAvatar, { backgroundColor: theme.tint }]} />
                        <View style={styles.skLines}>
                          <View style={[styles.skLine, { backgroundColor: theme.tint }]} />
                          <View style={[styles.skLine, { backgroundColor: theme.tint, width: '58%' }]} />
                        </View>
                      </View>
                    ))}
                  </View>
                ) : (
                  <View style={styles.empty}>
                    <View style={[styles.emptyIcon, { backgroundColor: theme.brandTint }]}>
                      <Ionicons name="chatbubbles" size={34} color={theme.brand} />
                    </View>
                    <Text allowFontScaling={false} style={[styles.emptyTitle, { color: theme.ink }]}>{t('noMessages')}</Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setPicker(true)}
                      style={[styles.cta, { backgroundColor: theme.brand }]}
                    >
                      <Text allowFontScaling={false} style={styles.ctaText}>{t('newMessage')}</Text>
                    </Pressable>
                  </View>
                )
              )}
              ListFooterComponent={(
                <>
                  {band.length > 0 && (
                    <View style={[styles.band, { borderTopColor: theme.canvas }]}>
                      <Text allowFontScaling={false} style={[styles.bandLabel, { color: theme.muted }]}>
                        {t('mutualBand')}
                      </Text>
                      {band.map(row => (
                        <ChatInboxRow
                          key={row.key}
                          row={row}
                          onOpen={openThread}
                          onOpenRoom={openRoom}
                          onDelete={() => void drop(row)}
                        />
                      ))}
                    </View>
                  )}
                  {paging.hasMore && (
                    <ActivityIndicator style={{ paddingVertical: 14 }} color={theme.brand} />
                  )}
                </>
              )}
              onEndReachedThreshold={0.4}
              onEndReached={() => { if (paging.hasMore) void loadInboxMore(meId); }}
              refreshControl={(
                <RefreshControl
                  refreshing={fresh}
                  onRefresh={() => void reload()}
                  tintColor={theme.brand}
                  colors={[theme.brand]}
                />
              )}
            />
          </>
        )}

        {/* The site keeps the tab strip on the inbox and drops it only inside a thread,
            so the bar belongs here: the reader leaves by a tab, not by hunting a back. */}
        <BottomNav
          active="/messages"
          onTab={(key) => {
            if (key === '/messages') { void reload(); return; }
            if (key === '/') { router.push('/feed'); return; }
            if (key === '/video') { router.push('/video'); return; }
            if (key === '/marketplace') { router.push('/marketplace'); return; }
            if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/feed'); }
          }}
        />
      </SafeAreaView>

      {/* The pencil is the one door: inside it, a name opens a pair and the red pill beside
          its header opens a crowd. The site puts both in the same section, so the app does
          not ask the reader to go hunting for a second icon. */}
      {picker && me && (
        <ChatPeopleSheet
          exclude={[String(me.id)]}
          onClose={() => setPicker(false)}
          onGroup={() => { setPicker(false); setCreating(true); }}
          onSelect={(person) => { setPicker(false); openThread(person.username); }}
        />
      )}
      {creating && me && (
        <ChatGroupComposer
          mode="create"
          exclude={[String(me.id)]}
          meId={meId}
          onClose={() => setCreating(false)}
          onCreated={(gid) => openRoom(gid)}
        />
      )}
      {/* The pill clears the tab strip it sits over; the band does the keys. */}
      <ChatToast offset={BOTTOM_BAR} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  safe: { flex: 1 },
  // .header-title / .header-sub: 20px at 800 over a 13px muted line.
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 6, flexShrink: 0 },
  back: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  headCopy: { flex: 1 },
  title: { fontSize: 20, fontWeight: '800', lineHeight: 24 },
  sub: { fontSize: 13, marginTop: 2 },
  offNote: {
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 0,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // Nothing here trades height with the keys: the band narrows and the list gives, so
  // the search box keeps the height it was drawn at.
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginVertical: 12, flexShrink: 0 },
  search: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    borderRadius: 22,
    paddingHorizontal: 14,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  newChat: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  list: { paddingBottom: 8 },
  // The bar is in-flow, so the list has to swallow the leftover height or a short
  // inbox leaves it stranded in the middle of the screen.
  scroll: { flex: 1 },
  grow: { flex: 1, justifyContent: 'center' },
  band: { borderTopWidth: 6, paddingBottom: 8 },
  bandLabel: {
    paddingTop: 12,
    paddingBottom: 2,
    paddingHorizontal: 16,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.25,
    textTransform: 'uppercase',
  },
  skeletons: { paddingTop: 4 },
  skeleton: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16 },
  skAvatar: { width: 52, height: 52, borderRadius: 26 },
  skLines: { flex: 1, gap: 7 },
  skLine: { height: 12, borderRadius: 6, width: '78%' },
  empty: { alignItems: 'center', gap: 14, paddingVertical: 64, paddingHorizontal: 24 },
  emptyIcon: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center', maxWidth: 340, lineHeight: 22 },
  cta: {
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 9999,
  },
  ctaText: { color: ON_BRAND, fontSize: 14, fontWeight: '700' },
});
