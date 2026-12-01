import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, mediaUrl, type Page } from '../lib/api';
import { useApp } from '../lib/AppContext';

interface MediaRow {
  id: number;
  kind?: string;
  url?: string;
  file?: string;
  width?: number;
  height?: number;
}

export interface Post {
  id: number;
  author_username: string;
  author_name?: string;
  author_avatar_url?: string;
  author_verified?: boolean;
  text?: string;
  created_at: string;
  like_count?: number;
  comment_count?: number;
  media: MediaRow[];
}

function timeAgo(iso: string): string {
  const secs = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

function Row({ post }: { post: Post }) {
  const { theme } = useApp();
  const photo = post.media?.find((m) => (m.kind || '').startsWith('image'));
  const src = mediaUrl(photo?.url || photo?.file);
  const ratio = photo?.width && photo?.height ? photo.width / photo.height : undefined;
  return (
    <View style={[s.row, { backgroundColor: theme.card, borderColor: theme.line }]}>
      <View style={s.head}>
        {post.author_avatar_url ? (
          <Image source={{ uri: mediaUrl(post.author_avatar_url) || undefined }} style={s.avatar} />
        ) : (
          <View style={[s.avatar, { backgroundColor: theme.surface }]} />
        )}
        <View style={{ flex: 1 }}>
          <Text style={[s.name, { color: theme.ink }]}>
            {post.author_name || post.author_username}
            {post.author_verified ? ' \u2713' : ''}
          </Text>
          <Text style={[s.sub, { color: theme.muted }]}>@{post.author_username} · {timeAgo(post.created_at)}</Text>
        </View>
      </View>
      {post.text ? <Text style={[s.text, { color: theme.ink }]}>{post.text}</Text> : null}
      {src ? (
        <Image
          source={{ uri: src }}
          style={[s.photo, ratio ? { aspectRatio: ratio } : { height: 260 }]}
          resizeMode="cover"
        />
      ) : null}
      <View style={s.counts}>
        <Text style={[s.count, { color: theme.muted }]}>{'\u2661'} {post.like_count ?? 0}{'   '}{'\u{1F4AC}'} {post.comment_count ?? 0}</Text>
      </View>
    </View>
  );
}

export default function Feed() {
  const { me, signOut, theme } = useApp();
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (next: boolean, current: string | null) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const page = await api.get<Page<Post>>('/api/feed/', next && current ? { cursor: current } : undefined);
      setPosts((rows) => (next ? [...rows, ...page.results] : page.results));
      setCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Could not load the feed.');
    } finally {
      setBusy(false);
    }
  }, [busy]);

  useEffect(() => { void load(false, null); }, []);

  async function refresh() {
    setRefreshing(true);
    try {
      const page = await api.get<Page<Post>>('/api/feed/');
      setPosts(page.results);
      setCursor(page.next_cursor);
      setHasMore(page.has_more);
    } catch { /* the list stays as it was */ } finally {
      setRefreshing(false);
    }
  }

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: theme.canvas }]}>
      <View style={s.top}>
        <Text style={[s.word, { color: theme.ink }]}>Exposing</Text>
        <Pressable onPress={signOut} hitSlop={12}>
          <Text style={[s.out, { color: theme.muted }]}>{me?.username ?? ''} · Sign out</Text>
        </Pressable>
      </View>
      {error ? <Text style={[s.error, { color: theme.brand }]}>{error}</Text> : null}
      <FlatList
        data={posts}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <Row post={item} />}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        contentContainerStyle={s.list}
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (hasMore) void load(true, cursor); }}
        ListFooterComponent={hasMore && busy ? <ActivityIndicator style={{ padding: 18 }} /> : undefined}
        ListEmptyComponent={!busy ? <Text style={s.empty}>Nothing here yet.</Text> : undefined}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.muted} colors={[theme.brand]} />}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  word: { fontSize: 22, fontWeight: '800', letterSpacing: 0.5 },
  out: { fontSize: 13 },
  error: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 13 },
  list: { paddingHorizontal: 10, paddingBottom: 32 },
  row: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 10, paddingHorizontal: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  avatar: { width: 38, height: 38, borderRadius: 19 },
  name: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12, marginTop: 1 },
  text: { fontSize: 15, lineHeight: 21, marginBottom: 8 },
  photo: { width: '100%', borderRadius: 12, marginBottom: 8 },
  counts: { flexDirection: 'row' },
  count: { fontSize: 13 },
  empty: { textAlign: 'center', color: '#8A9099', paddingVertical: 40 },
});
