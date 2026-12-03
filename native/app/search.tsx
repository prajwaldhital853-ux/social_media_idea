import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import FeedSkeleton, { ShimmerClock } from '../components/FeedSkeleton';
import Avatar from '../components/Avatar';
import Icon from '../components/Icon';
import PostCard from '../components/PostCard';
import { Toast } from '../components/Chrome';
import { useApp } from '../lib/AppContext';
import { api, type Page, type Query } from '../lib/api';
import { mapPerson, mapPost, type Person, type Post } from '../lib/feed';
import { takePostDraft } from '../lib/draftMedia';

/**
 * The search page, ported from the site's /explore: the field pinned under the status
 * bar, the people who answered, the posts that mentioned it, and nothing else. The site
 * hands this page no bottom menu and no brand bar (`/explore` is one of its focused
 * pages), so neither does the app.
 *
 * One `q` asks two doors. People come from /api/users/ and posts and hashtags from
 * /api/posts/, each keyed at ten a page; both walk forward on the same tap.
 */

/** The site's own ceilings on the term and on how many it remembers. */
const TERM_MAX = 128;
const HISTORY_MAX = 20;

interface Shelf<T> {
  rows: T[];
  cursor: string | null;
  done: boolean;
  loaded: boolean;
  loading: boolean;
  failed: boolean;
}

const EMPTY: Shelf<never> = {
  rows: [], cursor: null, done: false, loaded: false, loading: false, failed: false,
};

export default function SearchScreen() {
  const { me, mode, theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ q?: string }>();
  const query = String(params.q || '');
  const normalized = query.trim().toLocaleLowerCase();
  const searching = normalized ? query.trim().slice(0, TERM_MAX) : '';

  const [input, setInput] = useState(query);
  const [history, setHistory] = useState<string[]>([]);
  const [menu, setMenu] = useState<string | null>(null);
  const [people, setPeople] = useState<Shelf<Person>>(EMPTY);
  const [posts, setPosts] = useState<Shelf<Post>>(EMPTY);
  const [toast, setToast] = useState('');
  const gen = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // A card of this page that the composer just saved is rewritten in place with the row
  // the server answered. The list is a term's answer, so it is deliberately not re-read on
  // arrival: the search would come back in a different order under the reader.
  useFocusEffect(useCallback(() => {
    const edited = takePostDraft();
    if (!edited) return;
    setPosts(prev => ({ ...prev, rows: prev.rows.map(p => (p.id === edited.row.id ? edited.row : p)) }));
    showToast(edited.line);
  }, [showToast]));

  const key = `exposing-search-history:${me?.id || 'guest'}`;

  // The remembered terms and the term being read are the same write, in the site's
  // order: newest first, twenty deep, nothing longer than the field itself.
  useEffect(() => {
    let live = true;
    const term = query.trim().slice(0, TERM_MAX);
    void (async () => {
      let recent: string[] = [];
      try {
        const saved = JSON.parse((await AsyncStorage.getItem(key)) || '[]');
        if (Array.isArray(saved)) {
          recent = saved.filter((s: unknown): s is string => typeof s === 'string' && s.length <= TERM_MAX).slice(0, HISTORY_MAX);
        }
      } catch { /* a shelf nobody can read starts empty */ }
      if (term) {
        recent = [term, ...recent.filter(s => s.toLocaleLowerCase() !== term.toLocaleLowerCase())].slice(0, HISTORY_MAX);
      }
      if (!live) return;
      setHistory(recent);
      try { await AsyncStorage.setItem(key, JSON.stringify(recent)); } catch { /* the term still searched */ }
    })();
    return () => { live = false; };
  }, [query, key]);

  const door = useCallback(async <T,>(
    path: string,
    next: string | null,
    map: (row: Record<string, unknown>) => T,
  ): Promise<{ rows: T[]; cursor: string | null; done: boolean }> => {
    const q: Query = { q: searching };
    if (next) q.cursor = next;
    const page = await api.get<Page<Record<string, unknown>>>(path, q);
    return { rows: (page.results || []).map(map), cursor: page.next_cursor || null, done: page.has_more === false };
  }, [searching]);

  const pullPeople = useCallback(async (next: string | null, mine: number) => {
    setPeople(prev => ({ ...prev, loading: true, failed: false }));
    try {
      const page = await door('/api/users/', next, mapPerson);
      if (mine !== gen.current) return;
      setPeople(prev => {
        const seen = new Set(prev.rows.map(r => r.id));
        return {
          rows: next ? [...prev.rows, ...page.rows.filter(r => !seen.has(r.id))] : page.rows,
          cursor: page.cursor, done: page.done, loaded: true, loading: false, failed: false,
        };
      });
    } catch {
      if (mine !== gen.current) return;
      setPeople(prev => ({ ...prev, loaded: true, loading: false, failed: true }));
    }
  }, [door]);

  const pullPosts = useCallback(async (next: string | null, mine: number) => {
    setPosts(prev => ({ ...prev, loading: true, failed: false }));
    try {
      const page = await door('/api/posts/', next, mapPost);
      if (mine !== gen.current) return;
      setPosts(prev => {
        const seen = new Set(prev.rows.map(r => r.id));
        return {
          rows: next ? [...prev.rows, ...page.rows.filter(r => !seen.has(r.id))] : page.rows,
          cursor: page.cursor, done: page.done, loaded: true, loading: false, failed: false,
        };
      });
    } catch {
      if (mine !== gen.current) return;
      setPosts(prev => ({ ...prev, loaded: true, loading: false, failed: true }));
    }
  }, [door]);

  // A new term is a new page: both doors start at the head, and a reply that lands
  // after the reader moved on is dropped rather than painted over the newer answers.
  useEffect(() => {
    const mine = ++gen.current;
    setInput(query);
    setMenu(null);
    setPeople(EMPTY);
    setPosts(EMPTY);
    if (!searching) return;
    void pullPeople(null, mine);
    void pullPosts(null, mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching]);

  const search = (value: string) => {
    const term = value.trim();
    router.replace(term ? `/search?q=${encodeURIComponent(term.slice(0, TERM_MAX))}` : '/search');
  };

  const loading = !!searching && (!people.loaded || !posts.loaded);
  const failed = !!searching && (people.failed || posts.failed);
  const more = !!(people.rows.length || posts.rows.length) && (!people.done || !posts.done);

  // One tap walks both doors, and a door that never answered gets its head read again.
  const loadMore = () => {
    if (people.failed && !people.cursor) void pullPeople(null, gen.current);
    else if (people.cursor) void pullPeople(people.cursor, gen.current);
    if (posts.failed && !posts.cursor) void pullPosts(null, gen.current);
    else if (posts.cursor) void pullPosts(posts.cursor, gen.current);
  };

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/feed');
  };

  const drop = async (term: string) => {
    const next = history.filter(s => s !== term);
    setHistory(next);
    setMenu(null);
    try { await AsyncStorage.setItem(key, JSON.stringify(next)); } catch { /* the row is gone from the screen */ }
  };

  const shownPeople = people.rows;
  const shownPosts = posts.rows.filter(p => p.status === 'live');
  const nothing = !loading && !failed && !shownPeople.length && !shownPosts.length;

  const skRow = (id: number) => (
    <View key={id} style={st.skRow}>
      <View style={[st.skDisc, { backgroundColor: theme.line }]} />
      <View style={st.skLines}>
        <View style={[st.skLine, { backgroundColor: theme.line, width: '62%' }]} />
        <View style={[st.skLine, { backgroundColor: theme.line, width: '40%' }]} />
      </View>
    </View>
  );

  return (
    <View style={[st.screen, { backgroundColor: theme.paper }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />

      {/* `.search-detail-header` is 10px over the content band, and the focused page
          rule adds the status bar's own height on top of its 6px. */}
      <View style={[st.head, { paddingTop: insets.top + 6, borderBottomColor: theme.line, backgroundColor: theme.paper }]}>
        <View style={st.headRow}>
          <Pressable onPress={back} hitSlop={8} style={st.headBack} accessibilityRole="button" accessibilityLabel={t('back')}>
            <Icon name="back" size={22} color={theme.ink} />
          </Pressable>
          <Text allowFontScaling={false} numberOfLines={1} style={[st.headTitle, { color: theme.ink }]}>{t('search')}</Text>
          <View style={st.headSpacer} />
        </View>
        <View style={[st.field, { backgroundColor: theme.surface, borderColor: theme.line }]}>
          <Icon name="search" size={17} color={theme.muted} />
          <TextInput
            value={input}
            onChangeText={(v) => { setInput(v); if (!v) search(''); }}
            onSubmitEditing={() => search(input)}
            returnKeyType="search"
            maxLength={TERM_MAX}
            placeholder={t('searchPh')}
            placeholderTextColor={theme.muted}
            accessibilityLabel={t('searchPh')}
            style={[st.input, { color: theme.ink }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('search')}
            onPress={() => search(input)}
            style={({ pressed }) => [st.go, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
          >
            <Text allowFontScaling={false} style={st.goText}>{t('search')}</Text>
          </Pressable>
        </View>
      </View>

      {!normalized ? (
        <ScrollView
          style={st.fill}
          contentContainerStyle={[st.recent, { paddingBottom: 24 + insets.bottom }]}
        >
          <Text allowFontScaling={false} style={[st.recentTitle, { color: theme.ink }]}>{t('recentSearches')}</Text>
          {history.length ? history.map(term => (
            <View key={term} style={st.recentRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => search(term)}
                style={({ pressed }) => [st.recentTerm, pressed ? { backgroundColor: theme.tint } : null]}
              >
                <View style={[st.historyIcon, { backgroundColor: theme.surface }]}>
                  <Icon name="search" size={17} color={theme.muted} />
                </View>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.recentText, { color: theme.ink }]}>{term}</Text>
              </Pressable>
              <View style={st.recentActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Options for ${term}`}
                  onPress={() => setMenu(menu === term ? null : term)}
                  style={st.headBack}
                >
                  <Icon name="dots" size={20} color={theme.ink} />
                </Pressable>
                {menu === term && (
                  <View style={[st.recentMenu, { backgroundColor: theme.paper, borderColor: theme.line }]}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void drop(term)}
                      style={({ pressed }) => [st.recentMenuItem, pressed ? { backgroundColor: theme.tint } : null]}
                    >
                      <Text allowFontScaling={false} style={[st.recentMenuText, { color: theme.ink }]}>{t('deleteSearch')}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          )) : <Text style={[st.searchEmpty, { color: theme.muted }]}>{t('noRecent')}</Text>}
        </ScrollView>
      ) : (
        <FlatList
          style={st.fill}
          data={shownPosts}
          keyExtractor={(item) => `p${item.id}`}
          keyboardShouldPersistTaps="always"
          contentContainerStyle={[st.list, { paddingBottom: 24 + insets.bottom }]}
          ListHeaderComponent={(
            <>
              <Text allowFontScaling={false} style={[st.resultsTitle, { color: theme.ink }]}>
                {t('resultsFor', { query })}
              </Text>
              {!loading && shownPeople.map(person => (
                <Pressable
                  key={person.id}
                  accessibilityRole="link"
                  onPress={() => router.push(`/u/${person.username}`)}
                  style={({ pressed }) => [st.person, { borderBottomColor: theme.line }, pressed ? { backgroundColor: theme.tint } : null]}
                >
                  <Avatar person={person} size={36} />
                  <View style={st.personText}>
                    <Text allowFontScaling={false} numberOfLines={1} style={[st.personName, { color: theme.ink }]}>
                      {person.name || person.username}
                    </Text>
                    <Text allowFontScaling={false} numberOfLines={1} style={[st.personHandle, { color: theme.muted }]}>
                      @{person.username}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {loading && (
                <ShimmerClock>
                  <View style={st.skWrap}>{skRow(0)}</View>
                </ShimmerClock>
              )}
            </>
          )}
          renderItem={({ item }) => (
            <PostCard
              post={item}
              onToast={showToast}
              onNeedSignIn={() => router.push('/')}
              onBlock={(authorId) => {
                setPosts(prev => ({ ...prev, rows: prev.rows.filter(p => p.authorId !== authorId) }));
              }}
              onDeleted={(postId) => {
                setPosts(prev => ({ ...prev, rows: prev.rows.filter(p => p.id !== postId) }));
              }}
            />
          )}
          ListFooterComponent={(
            <View>
              {loading && (
                <ShimmerClock>
                  <View>
                    <FeedSkeleton />
                  </View>
                </ShimmerClock>
              )}
              {failed && !loading && (
                <View style={st.note}>
                  <Text style={[st.noteText, { color: theme.muted }]}>{t('searchFailed')}</Text>
                  <Pressable onPress={loadMore} style={[st.ghost, { borderColor: theme.line }]} accessibilityRole="button">
                    <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('retry')}</Text>
                  </Pressable>
                </View>
              )}
              {!failed && more && (
                <Pressable
                  onPress={loadMore}
                  disabled={people.loading || posts.loading}
                  style={({ pressed }) => [st.loadMore, pressed || people.loading || posts.loading ? { opacity: 0.6 } : null]}
                  accessibilityRole="button"
                >
                  <Text allowFontScaling={false} style={[st.loadMoreText, { color: theme.brand }]}>{t('loadMore')}</Text>
                </Pressable>
              )}
              {nothing && (
                <Text style={[st.feedEmpty, { color: theme.muted }]}>{t('noResults', { query })}</Text>
              )}
            </View>
          )}
        />
      )}

      <Toast message={toast} floor={0} onClose={() => setToast('')} />
    </View>
  );
}

const st = StyleSheet.create({
  screen: { flex: 1 },
  // A short answer has to hold the gap anyway, or what sits under it rides up.
  fill: { flex: 1 },
  // .search-detail-header: a column of 10px, 14px to the sides, 14px under the field.
  head: {
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headBack: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '800' },
  headSpacer: { width: 36 },
  // .search-field: 24px of pill, 4px 6px 4px 14px, 17px of glass in front of the words.
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 24,
    paddingTop: 4,
    paddingRight: 6,
    paddingBottom: 4,
    paddingLeft: 14,
  },
  input: { flex: 1, minWidth: 0, fontSize: 15, paddingVertical: 9, paddingHorizontal: 0 },
  go: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  goText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  recent: { paddingVertical: 20, paddingHorizontal: 16 },
  recentTitle: { fontSize: 18, fontWeight: '800', marginBottom: 16 },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  recentTerm: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  historyIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  recentText: { flex: 1, minWidth: 0, fontSize: 14 },
  recentActions: { position: 'relative', width: 36, height: 36, flexShrink: 0 },
  recentMenu: {
    position: 'absolute',
    zIndex: 10,
    top: 36,
    right: 0,
    minWidth: 145,
    padding: 6,
    borderRadius: 10,
    borderWidth: 1,
    elevation: 8,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
  },
  recentMenuItem: { padding: 10, borderRadius: 7 },
  recentMenuText: { fontSize: 13 },
  searchEmpty: { fontSize: 14, lineHeight: 22 },
  list: { flexGrow: 1 },
  resultsTitle: { marginVertical: 18, marginHorizontal: 16, fontSize: 16, fontWeight: '700' },
  // .search-person: 14px over the row, 16 to the sides, one line under the face.
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  personText: { flex: 1, minWidth: 0 },
  personName: { fontSize: 15, fontWeight: '700' },
  personHandle: { fontSize: 12 },
  skWrap: { padding: 10, paddingVertical: 14, paddingHorizontal: 16 },
  skRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  skDisc: { width: 44, height: 44, borderRadius: 22 },
  skLines: { flex: 1, gap: 7 },
  skLine: { height: 11, borderRadius: 5 },
  note: { alignItems: 'center', gap: 12, paddingVertical: 24, paddingHorizontal: 20 },
  noteText: { fontSize: 14, textAlign: 'center' },
  ghost: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 },
  ghostText: { fontSize: 13, fontWeight: '600' },
  loadMore: { alignItems: 'center', paddingVertical: 12, paddingTop: 2 },
  loadMoreText: { fontSize: 13.5, fontWeight: '700' },
  feedEmpty: { paddingVertical: 32, paddingHorizontal: 20, textAlign: 'center', fontSize: 14 },
});
