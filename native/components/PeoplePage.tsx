import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { BOTTOM_BAR, BottomNav, Toast, TopBar } from './Chrome';
import { ShimmerClock } from './FeedSkeleton';
import Avatar from './Avatar';
import Icon from './Icon';
import MenuSheet from './MenuSheet';
import SiteFooter from './SiteFooter';
import VerifiedBadge from './VerifiedBadge';
import { useApp } from '../lib/AppContext';
import { API_BASE, ApiError, api, type Page, type Query } from '../lib/api';
import { mapPerson, type Person } from '../lib/feed';
import { askGraph, cellFor, tapFollow, tapUnfollow, useGraph } from '../lib/graph';

/**
 * The circle page, ported from the site's PeoplePage and PeopleList: a title bar,
 * the owner strip that walks back to the profile, the follow-request card on the
 * reader's own followers page, and the rows of faces at ten a window. The circle
 * is the server's answer, in the server's order, cursor and all.
 */

const PAGE = 10;

type AskRow = Person & { request_id: number };

interface OwnerRow {
  id: number;
  username: string;
  name: string;
  avatar_url?: string;
  verified: boolean;
  followers: number;
  following: number;
  locked: boolean;
}

export default function PeoplePage({ kind }: { kind: 'followers' | 'following' }) {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ username: string }>();
  const username = decodeURIComponent(String(params.username || ''));
  useGraph();

  const [owner, setOwner] = useState<OwnerRow | null>(null);
  const [stage, setStage] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [people, setPeople] = useState<Person[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [asks, setAsks] = useState<AskRow[]>([]);
  const [limit, setLimit] = useState(PAGE);
  const [paging, setPaging] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState('');
  const busy = useRef(false);
  const gen = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const openWeb = useCallback((path: string) => {
    showToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}${path}`).catch(() => { /* the toast already said it */ });
  }, [showToast, t]);

  /** The owner strip's numbers come from the profile row, not from the list. */
  const loadOwner = useCallback((quiet?: boolean) => {
    if (!username) { setStage('missing'); return; }
    const mine = ++gen.current;
    if (!quiet) setStage('loading');
    api.get<OwnerRow>(`/api/profiles/${username}/`)
      .then(row => {
        if (mine !== gen.current) return;
        setOwner({
          id: Number(row.id),
          username: row.username,
          name: row.name,
          avatar_url: row.avatar_url,
          verified: row.verified === true,
          followers: Number(row.followers) || 0,
          following: Number(row.following) || 0,
          locked: row.locked === true,
        });
        setStage('ready');
      })
      .catch(err => {
        if (mine !== gen.current || quiet) return;
        setStage(err instanceof ApiError && err.status === 404 ? 'missing' : 'error');
      });
  }, [username]);

  const pullCircle = useCallback(async (next?: string | null) => {
    if (!username) return;
    const mine = gen.current;
    busy.current = true;
    setPaging(true);
    const q: Query = {};
    if (next) q.cursor = next;
    try {
      const page = await api.get<Page<Record<string, unknown>>>(`/api/users/${username}/${kind}/`, q);
      if (mine !== gen.current) return;
      const fresh = (page.results || []).map(mapPerson);
      setPeople(prev => {
        if (!next) return fresh;
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...fresh.filter(p => !seen.has(p.id))];
      });
      setCursor(page.next_cursor || null);
      setDone(page.has_more === false);
      setLoaded(true);
    } catch {
      if (mine === gen.current) setLoaded(true);
    } finally {
      busy.current = false;
      setPaging(false);
    }
  }, [username, kind]);

  /** The ask card lives only on the reader's own followers page. */
  const loadAsks = useCallback(() => {
    if (!username) return;
    api.get<{ results?: Record<string, unknown>[] }>('/api/follows/requests/')
      .then(row => setAsks(((row?.results || []) as { request_id: unknown }[]).map(r => ({
        ...mapPerson(r),
        request_id: Number(r.request_id),
      }))))
      .catch(() => setAsks([]));
  }, [username]);

  // A new username or the other circle starts the page over.
  useEffect(() => {
    setOwner(null);
    setPeople([]);
    setAsks([]);
    setCursor(null);
    setDone(false);
    setLoaded(false);
    setLimit(PAGE);
    loadOwner();
    void pullCircle();
    if (kind === 'followers') loadAsks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [username, kind]);

  // Every face the page holds gets one quiet state read: the pill's word comes
  // from the same store the feed cards read.
  useEffect(() => {
    if (!me) return;
    for (const p of people) askGraph(p.username);
  }, [people, me]);

  // An answer or a removal moves a real edge, so the page re-reads the circle,
  // the asks and the totals rather than trusting the one row it just changed.
  const settle = () => {
    loadOwner(true);
    void pullCircle();
    if (kind === 'followers') loadAsks();
  };

  const answer = async (ask: AskRow, yes: boolean) => {
    try {
      await api.post(`/api/follows/requests/${ask.request_id}/${yes ? 'accept' : 'decline'}/`, { username: ask.username });
    } catch (err) {
      showToast(err instanceof ApiError ? err.detail : 'Could not answer that request.');
      return;
    }
    settle();
  };

  const dropFollower = async (who: string) => {
    try {
      await api.del(`/api/follows/${who}/follower/`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.detail : 'Could not remove.');
      return;
    }
    settle();
  };

  const toggle = async (who: string) => {
    if (!me) { router.push('/'); return; }
    if (cellFor(who)?.follow === 'none') await tapFollow(who, showToast);
    else await tapUnfollow(who, showToast);
  };

  /** The pill's words: an edge that stands is unfollow, an open ask is requested,
   *  and somebody who already follows this seat is asked back before anything else. */
  const pillLabel = (p: Person) => {
    const state = cellFor(p.username)?.follow || 'none';
    if (state === 'following') return t('unfollow');
    if (state === 'pending') return t('requested');
    if (cellFor(p.username)?.follows_me) return t('followBack');
    if (p.private) return t('requestFollow');
    return t('follow');
  };

  const onEndReached = () => {
    if (limit < people.length) { setLimit(n => n + PAGE); return; }
    if (!busy.current && cursor && !done) void pullCircle(cursor);
  };

  const onScroll = useCallback((e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) onEndReached();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people.length, limit, cursor, done]);

  const own = !!me && !!owner && (me.id === owner.id || me.username.toLowerCase() === username.toLowerCase());
  const hidden = !!owner?.locked && !own;
  const emptyText = hidden ? t('privateNotice') : kind === 'followers' ? t('noFollowers') : t('noFollowing');
  const title = owner
    ? (kind === 'followers' ? t('followersOf', { name: owner.name || owner.username }) : t('followingOf', { name: owner.name || owner.username }))
    : (kind === 'followers' ? t('followers') : t('followingCount'));
  const shown = people.slice(0, limit);

  const backOut = () => {
    if (router.canGoBack()) router.back();
    else router.push(`/u/${username}`);
  };

  const skRow = (key: number) => (
    <View key={key} style={s.skRow}>
      <View style={[s.skDisc, { backgroundColor: theme.line }]} />
      <View style={s.skLines}>
        <View style={[s.skLine, { backgroundColor: theme.line, width: '62%' }]} />
        <View style={[s.skLine, { backgroundColor: theme.line, width: '40%' }]} />
      </View>
    </View>
  );

  return (
    <View style={[s.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <TopBar
        onDrawer={() => setDrawer(true)}
        onSearch={() => router.push('/search')}
        onBell={() => openWeb('/notifications')}
        unread={0}
      />

      <View style={[s.header, { borderBottomColor: theme.line }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={backOut}
          style={s.headerBack}
          hitSlop={8}
        >
          <Icon name="back" size={22} color={theme.ink} />
        </Pressable>
        <Text allowFontScaling={false} numberOfLines={1} style={[s.headerTitle, { color: theme.ink }]}>{title}</Text>
        <View style={s.headerSpacer} />
      </View>

      {/* Each branch owns the space between the header and the bar, so the nav keeps
          its seat at the foot of the window whether the circle is still arriving. */}
      {stage === 'loading' ? (
        <ShimmerClock>
          <View style={[s.list, s.fill]}>
            {[0, 1, 2, 3, 4, 5].map(skRow)}
          </View>
        </ShimmerClock>
      ) : stage === 'missing' ? (
        <View style={[s.missing, s.fill]}>
          <Text style={[s.missingText, { color: theme.muted }]}>{t('noUser')}</Text>
          <Pressable accessibilityRole="link" onPress={backOut} hitSlop={8}>
            <Text style={[s.missingLink, { color: theme.brand }]}>{t('back')}</Text>
          </Pressable>
        </View>
      ) : stage === 'error' ? (
        <View style={[s.missing, s.fill]}>
          <Text style={[s.missingText, { color: theme.muted }]}>{t('listFailed')}</Text>
          <Pressable accessibilityRole="button" onPress={() => { loadOwner(); void pullCircle(); }} style={[s.retryBtn, { borderColor: theme.line }]}>
            <Text allowFontScaling={false} style={[s.retryText, { color: theme.brand }]}>{t('retry')}</Text>
          </Pressable>
        </View>
      ) : owner && (
        <ScrollView style={s.fill} onScroll={onScroll} scrollEventThrottle={16}>
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push(`/u/${owner.username}`)}
            style={({ pressed }) => [s.owner, { borderColor: theme.line, backgroundColor: pressed ? theme.tint : theme.surface }]}
          >
            <Avatar person={{ id: owner.id, name: owner.name, username: owner.username, avatar: owner.avatar_url }} size={40} />
            <View style={s.ownerText}>
              <View style={s.ownerName}>
                <Text allowFontScaling={false} numberOfLines={1} style={[s.ownerNameText, { color: theme.ink }]}>
                  {owner.name || owner.username}
                </Text>
                {!!owner.verified && <VerifiedBadge size={14} />}
              </View>
              <Text allowFontScaling={false} numberOfLines={1} style={[s.ownerSub, { color: theme.muted }]}>
                @{owner.username} · {kind === 'followers' ? owner.followers : owner.following} {kind === 'followers' ? t('followers') : t('followingCount')}
              </Text>
            </View>
          </Pressable>

          {own && kind === 'followers' && (
            <View style={[s.asks, { borderColor: theme.line }]}>
              <View style={s.asksHead}>
                <Icon name="lock" size={15} color={theme.brand} />
                <Text allowFontScaling={false} style={[s.asksTitle, { color: theme.ink }]}>{t('followRequests')}</Text>
                {asks.length > 0 && (
                  <View style={[s.asksCount, { backgroundColor: theme.brand }]}>
                    <Text allowFontScaling={false} style={[s.asksCountText, { color: theme.onBrand }]}>{asks.length}</Text>
                  </View>
                )}
              </View>
              {asks.length === 0 ? (
                <Text style={[s.asksEmpty, { color: theme.muted }]}>{t('requestsEmpty')}</Text>
              ) : asks.map(ask => (
                <View key={ask.request_id} style={s.row}>
                  <Pressable accessibilityRole="link" onPress={() => router.push(`/u/${ask.username}`)} style={s.id}>
                    <Avatar person={ask} size={48} />
                    <View style={s.meta}>
                      <View style={s.nameRow}>
                        <Text allowFontScaling={false} numberOfLines={1} style={[s.name, { color: theme.ink }]}>
                          {ask.name || ask.username}
                        </Text>
                        {!!ask.verified && <VerifiedBadge size={14} />}
                      </View>
                      <Text allowFontScaling={false} numberOfLines={1} style={[s.handle, { color: theme.muted }]}>@{ask.username}</Text>
                    </View>
                  </Pressable>
                  <View style={s.askActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void answer(ask, true)}
                      style={[s.pill, { backgroundColor: theme.brand }]}
                    >
                      <Text allowFontScaling={false} style={[s.pillText, { color: theme.onBrand }]}>{t('confirm')}</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void answer(ask, false)}
                      style={[s.ghost, { borderColor: theme.line }]}
                    >
                      <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('delete')}</Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          )}

          <View style={s.list}>
            {people.length === 0 ? (
              loaded ? (
                <Text style={[s.empty, { color: theme.muted }]}>{emptyText}</Text>
              ) : (
                <ShimmerClock>
                  <View>
                    {[0, 1, 2, 3, 4].map(skRow)}
                  </View>
                </ShimmerClock>
              )
            ) : (
              <>
                {shown.map(p => {
                  const state = cellFor(p.username)?.follow || 'none';
                  const mine = !!me && p.id === me.id;
                  return (
                    <View key={p.id} style={s.row}>
                      <Pressable accessibilityRole="link" onPress={() => router.push(`/u/${p.username}`)} style={s.id}>
                        <Avatar person={p} size={48} />
                        <View style={s.meta}>
                          <View style={s.nameRow}>
                            <Text allowFontScaling={false} numberOfLines={1} style={[s.name, { color: theme.ink }]}>
                              {p.name || p.username}
                            </Text>
                            {!!p.verified && <VerifiedBadge size={14} />}
                          </View>
                          <Text allowFontScaling={false} numberOfLines={1} style={[s.handle, { color: theme.muted }]}>@{p.username}</Text>
                        </View>
                      </Pressable>
                      {me && !mine && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void toggle(p.username)}
                          style={[s.pill, state === 'none'
                            ? { backgroundColor: theme.brand }
                            : { backgroundColor: theme.surface, borderColor: theme.line }]}
                        >
                          <Text
                            allowFontScaling={false}
                            style={[s.pillText, { color: state === 'none' ? theme.onBrand : state === 'pending' ? theme.muted : theme.ink }]}
                          >
                            {pillLabel(p)}
                          </Text>
                        </Pressable>
                      )}
                      {!me && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => router.push('/')}
                          style={[s.pill, { backgroundColor: theme.brand }]}
                        >
                          <Text allowFontScaling={false} style={[s.pillText, { color: theme.onBrand }]}>{t('follow')}</Text>
                        </Pressable>
                      )}
                      {!mine && own && kind === 'followers' && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void dropFollower(p.username)}
                          style={[s.ghost, { borderColor: theme.line }]}
                        >
                          <Text allowFontScaling={false} style={[s.ghostText, { color: theme.ink }]}>{t('remove')}</Text>
                        </Pressable>
                      )}
                    </View>
                  );
                })}
                {paging && (
                  <ShimmerClock>
                    <View>
                      {[0, 1, 2].map(skRow)}
                    </View>
                  </ShimmerClock>
                )}
                <View style={s.sentinel} />
              </>
            )}
          </View>
          <SiteFooter onContact={() => openWeb('/contact')} />
        </ScrollView>
      )}

      <BottomNav
        active="/u"
        onTab={(key) => {
          if (key === '/') { router.push('/feed'); return; }
          if (key === '/me') { if (me) router.push(`/u/${me.username}`); else router.push('/'); return; }
          if (key === '/marketplace') { router.push('/marketplace'); return; }
          if (key === '/messages') { if (me) router.push('/messages'); else router.push('/'); return; }
          openWeb(key);
        }}
        unreadMsg={0}
        feedNew={0}
      />
      <MenuSheet open={drawer} onClose={() => setDrawer(false)} onToast={showToast} onSignedOut={() => settle()} />
      <Toast message={toast} floor={BOTTOM_BAR} onClose={() => setToast('')} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 56,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  headerBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '700' },
  headerSpacer: { width: 36 },
  missing: { alignItems: 'center', gap: 10, paddingVertical: 60, paddingHorizontal: 20 },
  missingText: { fontSize: 14 },
  missingLink: { fontSize: 14, fontWeight: '700' },
  retryBtn: { marginTop: 4, paddingVertical: 8, paddingHorizontal: 24, borderRadius: 999, borderWidth: 1 },
  retryText: { fontSize: 13.5, fontWeight: '700' },
  owner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 2,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  ownerText: { flex: 1, minWidth: 0, gap: 1 },
  ownerName: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  ownerNameText: { fontSize: 14.5, fontWeight: '700', flexShrink: 1 },
  ownerSub: { fontSize: 12 },
  asks: {
    marginHorizontal: 12,
    marginVertical: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  asksHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 6 },
  asksTitle: { fontSize: 14, fontWeight: '800' },
  asksCount: {
    minWidth: 19,
    height: 19,
    paddingHorizontal: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  asksCountText: { fontSize: 11, fontWeight: '800' },
  asksEmpty: { marginTop: 4, marginBottom: 2, fontSize: 13 },
  list: { paddingHorizontal: 8, paddingVertical: 6, paddingBottom: 32 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  id: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  handle: { fontSize: 12 },
  askActions: { flexDirection: 'row', gap: 7, flexShrink: 0 },
  pill: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    flexShrink: 0,
  },
  pillText: { fontSize: 12, fontWeight: '700' },
  ghost: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  ghostText: { fontSize: 12, fontWeight: '600' },
  empty: { paddingVertical: 40, paddingHorizontal: 20, textAlign: 'center', fontSize: 14 },
  sentinel: { height: 2 },
  skRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 8 },
  skDisc: { width: 48, height: 48, borderRadius: 24 },
  skLines: { flex: 1, gap: 7 },
  skLine: { height: 10, borderRadius: 5 },
});
