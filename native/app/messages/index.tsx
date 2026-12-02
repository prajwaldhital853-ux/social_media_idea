import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Dimensions, FlatList, Keyboard, KeyboardAvoidingView, Platform,
  Pressable, RefreshControl, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { BOTTOM_BAR, BottomNav } from '../../components/Chrome';
import ChatInboxRow from '../../components/chat/InboxRow';
import ChatPeopleSheet from '../../components/chat/PeopleSheet';
import ChatToast from '../../components/chat/Toast';
import { useApp } from '../../lib/AppContext';
import { ON_BRAND } from '../../lib/chat';
import {
  hideConversation, loadFeatureLock, loadInbox, loadInboxMore, pullBadge,
  showToast, startChat, useChatStore,
} from '../../lib/chatStore';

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
  const [fresh, setFresh] = useState(false);
  const [lift, setLift] = useState(0);
  const full = useRef(Dimensions.get('window').height);
  const meId = me ? String(me.id) : '';

  // Edge-to-edge Android paints the keys over the list instead of shrinking it, and
  // older builds shrink it on their own. The window tells which one happened, so the
  // strip is lifted once and not twice. iOS is handed the same lift by the avoider.
  useEffect(() => {
    if (Platform.OS === 'ios') return undefined;
    const show = Keyboard.addListener('keyboardDidShow', ev => {
      const win = Dimensions.get('window').height;
      full.current = Math.max(full.current, win);
      setLift(Math.max(0, ev.endCoordinates.height - Math.max(0, full.current - win)));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setLift(0));
    return () => { show.remove(); hide.remove(); };
  }, []);

  useEffect(() => {
    if (!meId) return;
    startChat(meId);
    void loadFeatureLock();
    void loadInbox(meId);
  }, [meId]);

  // The app has no live wire the way the site does, so the badge is the one thing
  // asked for on a beat: a number that grew pulls the rows the list has never seen.
  useEffect(() => {
    if (!meId) return undefined;
    void pullBadge();
    const id = setInterval(() => void pullBadge(), 15000);
    return () => clearInterval(id);
  }, [meId]);

  const { rows, paging } = store.inbox;
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => rows.filter(row =>
    !needle
      || row.person.name.toLowerCase().includes(needle)
      || row.person.username.toLowerCase().includes(needle),
  ), [rows, needle]);
  const threads = shown.filter(row => !row.suggested);
  const band = shown.filter(row => row.suggested).slice(0, 6);
  const totalUnread = rows.reduce((n, row) => n + row.unread, 0);

  const openThread = (username: string) => router.push(`/messages/${username}`);
  const drop = async (id: string) => {
    const person = rows.find(row => row.person.id === id)?.person;
    if (!person) return;
    if (await hideConversation(meId, person)) showToast(t('chatDeleted'));
  };

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.paper }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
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
              data={threads}
              keyExtractor={row => row.person.id}
              style={styles.scroll}
              contentContainerStyle={styles.list}
              renderItem={({ item }) => (
                <ChatInboxRow
                  row={item}
                  onOpen={openThread}
                  onDelete={() => void drop(item.person.id)}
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
                          key={row.person.id}
                          row={row}
                          onOpen={openThread}
                          onDelete={() => void drop(row.person.id)}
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
                  onRefresh={async () => {
                    setFresh(true);
                    await loadInbox(meId, { refresh: true });
                    void pullBadge();
                    setFresh(false);
                  }}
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
            if (key === '/messages') return;
            if (key === '/') { router.push('/feed'); return; }
            if (key === '/video') { router.push('/video'); return; }
            if (key === '/marketplace') { router.push('/marketplace'); return; }
            if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/'); }
          }}
          unreadMsg={store.unread}
          feedNew={0}
        />
        {/* The keys take the strip with them on Android, so the search box and the
            row being typed stay above both. */}
        {lift > 0 && <View style={{ height: lift, backgroundColor: theme.paper }} />}
      </SafeAreaView>

      {picker && me && (
        <ChatPeopleSheet
          exclude={[String(me.id)]}
          onClose={() => setPicker(false)}
          onSelect={(person) => { setPicker(false); openThread(person.username); }}
        />
      )}
      {/* The pill clears the tab strip it sits over, and the keys when they are up. */}
      <ChatToast offset={BOTTOM_BAR + lift} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  safe: { flex: 1 },
  // .header-title / .header-sub: 20px at 800 over a 13px muted line.
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 6 },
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
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginVertical: 12 },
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
