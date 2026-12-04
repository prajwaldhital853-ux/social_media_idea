import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon, { ReactionArt } from './Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../lib/AppContext';
import { ApiError, api } from '../lib/api';
import { Person, ReactionKind, compact, mapPerson } from '../lib/feed';
import Avatar from './Avatar';
import VerifiedBadge from './VerifiedBadge';

type FollowState = 'none' | 'pending' | 'following';

interface Reactor extends Person {
  kind: ReactionKind;
  me: boolean;
  followed: boolean;
}

interface Props {
  postId: number | string;
  /** What the tally is read off. A room's row is a message, not a post, and its crowd is the room. */
  kind?: 'post' | 'message';
  total: number;
  counts: Partial<Record<ReactionKind, number>>;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * Everyone who reacted, one page at a time. The card prints three names; this is
 * the rest of the crowd.
 *
 * It rises from the foot of the screen because four hundred people read very
 * differently in a thumb's reach than they do in a framed dialog.
 */
export default function ReactorsSheet({ postId, kind = 'post', total, counts, onClose, onToast }: Props) {
  const { theme, t, me } = useApp();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'all' | ReactionKind>('all');
  const [rows, setRows] = useState<Reactor[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [shown, setShown] = useState(total);
  const [serverCounts, setServerCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [follows, setFollows] = useState<Record<number, FollowState>>({});
  const rise = useRef(new Animated.Value(0)).current;
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    Animated.timing(rise, { toValue: 1, duration: 240, easing: Easing.bezier(0.2, 0.85, 0.25, 1), useNativeDriver: true }).start();
    return () => { live.current = false; };
  }, [rise]);

  const pull = useCallback(async (cursor?: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.get<{
        results: Record<string, unknown>[]; next: string | null; counts?: Record<string, number>; total?: number;
      }>('/api/reactions/people/', {
        target_type: kind,
        target_id: String(postId),
        ...(tab === 'all' ? {} : { kind: tab }),
        cursor,
      });
      if (!live.current) return;
      const people = (page.results || []).map(toPerson);
      setRows(prev => (cursor ? [...prev, ...people] : people));
      setNext(page.next || null);
      if (page.counts) setServerCounts(page.counts);
      if (typeof page.total === 'number') setShown(page.total);
    } catch {
      if (live.current) setError(t('listFailed'));
    } finally {
      if (live.current) setLoading(false);
    }
  }, [postId, kind, tab, t]);

  useEffect(() => {
    setRows([]);
    void pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const toggleFollow = async (person: Reactor) => {
    if (!me) { onToast(t('needLogin')); return; }
    const state = follows[person.id] || (person.followed ? 'following' : 'none');
    setFollows(prev => ({ ...prev, [person.id]: 'pending' }));
    try {
      if (state === 'following') await api.del(`/api/follows/${person.username}/`);
      else await api.post('/api/follows/', { username: person.username });
      setFollows(prev => ({ ...prev, [person.id]: state === 'following' ? 'none' : 'following' }));
    } catch (err) {
      setFollows(prev => ({ ...prev, [person.id]: state }));
      onToast(err instanceof ApiError ? err.detail : t('listFailed'));
    }
  };

  // The tabs wear the counts from the page the server last answered, with the
  // card's own mix standing in before that answer lands.
  const tally: Record<string, number> = tab === 'all' ? { ...counts, ...serverCounts } : serverCounts;
  const kinds = (['like', 'love', 'haha', 'wow', 'sad'] as ReactionKind[])
    .filter(kind => Number(tally[kind] || 0) > 0);

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.overlay}>
        <Pressable style={s.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <Animated.View
          style={[
            s.sheet,
            {
              backgroundColor: theme.paper,
              paddingBottom: insets.bottom,
              transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [700, 0] }) }],
            },
          ]}
        >
          <View style={s.head}>
            <Text style={[s.headText, { color: theme.ink }]}>{t('reactorsTitle')}</Text>
            <Pressable onPress={onClose} style={s.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[s.tabs, { borderBottomColor: theme.line }]}
            contentContainerStyle={s.tabsRow}
          >
            <Pressable
              onPress={() => setTab('all')}
              style={[s.tab, tab === 'all' ? { backgroundColor: theme.brandTint, borderColor: theme.brandRing } : { backgroundColor: theme.surface }, tab === 'all' ? s.tabOn : null]}
              accessibilityRole="tab"
            >
              <Text style={[s.tabText, { color: tab === 'all' ? theme.brandD : theme.muted }]}>{t('all')}</Text>
              {shown > 0 ? (
                <Text style={[s.tabText, { color: tab === 'all' ? theme.brandD : theme.muted }]}>{compact(shown)}</Text>
              ) : null}
            </Pressable>
            {kinds.map(kind => (
              <Pressable
                key={kind}
                onPress={() => setTab(kind)}
                style={[s.tab, tab === kind ? { backgroundColor: theme.brandTint, borderColor: theme.brandRing } : { backgroundColor: theme.surface }, tab === kind ? s.tabOn : null]}
                accessibilityRole="tab"
              >
                <ReactionArt kind={kind} size={18} />
                <Text style={[s.tabText, { color: tab === kind ? theme.brandD : theme.muted }]}>
                  {compact(Number(tally[kind] || 0))}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView style={s.list}>
            {error && !rows.length ? (
              <Text style={[s.empty, { color: theme.muted }]}>{error}</Text>
            ) : !loading && !rows.length ? (
              <Text style={[s.empty, { color: theme.muted }]}>{t('noReactions')}</Text>
            ) : (
              rows.map(person => {
                const state = stateOf(follows, person);
                return (
                <View key={person.id} style={s.row}>
                  <View style={s.id}>
                    <Avatar person={{ id: person.id, name: person.name, username: person.username, avatar: person.avatar }} size={44} />
                    <View style={s.meta}>
                      <View style={s.nameRow}>
                        <Text style={[s.name, { color: theme.ink }]} numberOfLines={1}>{person.name || person.username}</Text>
                        {person.verified ? <VerifiedBadge size={14} /> : null}
                      </View>
                      <Text style={[s.handle, { color: theme.muted }]} numberOfLines={1}>@{person.username}</Text>
                    </View>
                  </View>
                  <ReactionArt kind={person.kind} size={16} />
                  {!person.me && (
                    <Pressable
                      onPress={() => void toggleFollow(person)}
                      style={({ pressed }) => [
                        s.follow,
                        pressed ? s.followPressed : null,
                        state === 'following'
                          ? { backgroundColor: theme.surface, borderColor: theme.line, shadowOpacity: 0 }
                          : { backgroundColor: theme.brand, borderColor: 'transparent' },
                      ]}
                      accessibilityRole="button"
                    >
                      <Text style={[s.followText, { color: state === 'following' ? theme.ink : '#FFFFFF' }]}>
                        {state === 'following' ? t('unfollow') : state === 'pending' ? t('requested') : t('follow')}
                      </Text>
                    </Pressable>
                  )}
                </View>
                );
              })
            )}
            {loading && rows.length ? <View style={s.spin} /> : null}
            {next ? (
              <Pressable onPress={() => void pull(next)} style={s.more} accessibilityRole="button">
                <Text style={[s.moreText, { color: theme.brand }]}>{loading ? '…' : t('loadMore')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

function stateOf(follows: Record<number, FollowState>, person: Reactor): FollowState {
  return follows[person.id] || (person.followed ? 'following' : 'none');
}

function toPerson(row: Record<string, unknown>): Reactor {
  const person = mapPerson(row);
  return {
    ...person,
    kind: (row.kind as ReactionKind) || 'like',
    me: row.me === true,
    followed: row.followed === true,
  };
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(6,8,11,0.55)' },
  sheet: {
    width: '100%', maxWidth: 560, minHeight: '42%', maxHeight: '82%',
    borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 20, shadowOffset: { width: 0, height: -8 }, elevation: 20,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  headText: { fontSize: 15.5, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexGrow: 0, borderBottomWidth: 1 },
  tabsRow: { gap: 6, paddingHorizontal: 12, paddingBottom: 10 },
  tab: {
    flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: 999, borderWidth: 1, borderColor: 'transparent',
  },
  tabOn: { borderWidth: 1 },
  tabText: { fontSize: 12.5, fontWeight: '700' },
  tabEmoji: { fontSize: 18, lineHeight: 22, includeFontPadding: false },
  list: { flex: 1, paddingHorizontal: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 7 },
  id: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { fontSize: 14.5, fontWeight: '700', flexShrink: 1 },
  handle: { fontSize: 12 },
  kind: { fontSize: 26, lineHeight: 30, marginRight: 2, includeFontPadding: false },
  follow: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 6, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  followPressed: { transform: [{ scale: 0.97 }] },
  followText: { fontSize: 12, fontWeight: '700' },
  empty: { fontSize: 14, textAlign: 'center', padding: 32 },
  more: { alignItems: 'center', paddingVertical: 14 },
  moreText: { fontSize: 13, fontWeight: '700' },
  spin: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#E5E7EA', borderTopColor: '#B63740', alignSelf: 'center', marginVertical: 8 },
});
