import { useEffect, useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { API_BASE } from '../../lib/api';
import { loadShareCard, type ShareTarget } from '../../lib/chat';
import { useApp } from '../../lib/AppContext';

// A shared link is read once per thread, not once per repaint of the bubble.
const cards = new Map<string, ShareCardData>();

type ShareCardData = Awaited<ReturnType<typeof loadShareCard>>;

const keyOf = (target: ShareTarget): string =>
  target.kind === 'post' ? `post:${target.postId}:${target.index}` : `listing:${target.listingId}`;

const HOST = API_BASE.replace(/^https?:\/\//, '').replace(/\/$/, '');

interface Props {
  target: ShareTarget;
  /** The card under the composer repeats what the draft says, so it is not a link. */
  preview?: boolean;
  mine?: boolean;
}

export default function ChatShareCard({ target, preview, mine }: Props) {
  const { theme } = useApp();
  const router = useRouter();
  const key = keyOf(target);
  const [data, setData] = useState<ShareCardData | null | undefined>(
    cards.has(key) ? cards.get(key) : undefined,
  );

  useEffect(() => {
    if (cards.has(key)) return undefined;
    let live = true;
    void loadShareCard(target)
      .then((row) => {
        cards.set(key, row);
        if (live) setData(row);
      })
      // A card that cannot be read leaves the plain link, which is what the site keeps.
      .catch(() => {
        cards.set(key, null);
        if (live) setData(null);
      });
    return () => { live = false; };
  }, [key]);

  if (!data) return null;
  const body = (
    <View style={[styles.card, { backgroundColor: mine ? 'rgba(255,255,255,0.16)' : theme.surface }]}>
      <View style={[styles.art, { backgroundColor: mine ? 'rgba(255,255,255,0.14)' : theme.tint }]}>
        {data.art && !data.video
          ? <Image source={{ uri: data.art }} style={styles.img} resizeMode="cover" />
          : <Ionicons name={target.kind === 'listing' ? 'storefront' : 'videocam'} size={22} color={theme.muted} />}
      </View>
      <View style={styles.copy}>
        <Text allowFontScaling={false} numberOfLines={1} style={[styles.title, { color: mine ? '#FFFFFF' : theme.ink }]}>
          {data.title || 'Exposing'}
        </Text>
        <Text allowFontScaling={false} numberOfLines={2} style={[styles.line, { color: mine ? '#FFFFFF' : theme.ink }]}>
          {data.line}
        </Text>
        <Text allowFontScaling={false} numberOfLines={1} style={[styles.host, { color: mine ? '#FFFFFF' : theme.muted }]}>
          {HOST}
        </Text>
      </View>
    </View>
  );
  if (preview) return body;
  // A post has a page of its own in the app; a reel shelf and an advert do not
  // yet, so those two still open the page the card was copied from.
  const open = () => {
    if (target.kind === 'post' && /^\d+$/.test(target.postId)) router.push(`/post/${target.postId}`);
    else void Linking.openURL(`${API_BASE}${target.path}`);
  };
  return (
    <Pressable accessibilityRole="link" onPress={open}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: 10, marginTop: 6, padding: 6, maxWidth: 264, borderRadius: 12 },
  art: { width: 56, height: 56, borderRadius: 8, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  img: { width: 56, height: 56 },
  copy: { flex: 1, minWidth: 0, gap: 2, justifyContent: 'center' },
  title: { fontSize: 12.5, fontWeight: '700' },
  line: { fontSize: 11.5, opacity: 0.82, lineHeight: 15 },
  host: { fontSize: 10.5, opacity: 0.65 },
});
