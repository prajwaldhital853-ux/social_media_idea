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
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { api, ApiError, mediaUrl, type Page } from '../lib/api';
import { useApp } from '../lib/AppContext';
import { pullBadge, useChatStore } from '../lib/chatStore';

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
  const router = useRouter();
  const { me, signOut } = useApp();
  const chat = useChatStore();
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

  // The unread count on the messages door, on the same beat the site's top bar asks.
  useEffect(() => {
    if (!me) return undefined;
    void pullBadge();
    const id = setInterval(() => void pullBadge(), 20000);
    return () => clearInterval(id);
  }, [me]);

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
    <SafeAreaView style={s.screen}>
      <View style={s.top}>
        <Text style={s.word}>Exposing</Text>
        <View style={s.topActions}>
          <Pressable onPress={() => router.push('/messages')} hitSlop={10} style={s.messages}>
            <Ionicons name="chatbubbles-outline" size={23} color="#101114" />
            {chat.unread > 0 && (
              <View style={s.dot}>
                <Text style={s.dotText}>{chat.unread > 9 ? '9+' : chat.unread}</Text>
              </View>
            )}
          </Pressable>
          <Pressable onPress={signOut} hitSlop={12}>
            <Text style={s.out}>{me?.username ?? ''} · Sign out</Text>
          </Pressable>
        </View>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : null}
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#8A9099" />}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F2F4F7' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  messages: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute',
    top: -3,
    right: -7,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: '#B63740',
    borderWidth: 2,
    borderColor: '#F2F4F7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  word: { fontSize: 22, fontWeight: '800', color: '#101114', letterSpacing: 0.5 },
  out: { fontSize: 13, color: '#5A6470' },
  error: { paddingHorizontal: 16, paddingVertical: 8, color: '#B63740', fontSize: 13 },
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
  empty: { textAlign: 'center', color: '#5A6470', paddingVertical: 40 },
});
