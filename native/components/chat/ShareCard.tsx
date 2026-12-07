import { useEffect, useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { API_BASE } from '../../lib/api';
import { appPath, loadShareCard, type ShareTarget } from '../../lib/chat';
import { useApp } from '../../lib/AppContext';

// A shared link is read once per thread, not once per repaint of the bubble.
const cards = new Map<string, ShareCardData>();

// The cache is a convenience, not an archive. A reader who walks fifty threads in an
// evening would otherwise carry fifty card bodies for the rest of the session, so the
// oldest goes when the shelf is full; a card that comes back is re-read, as it was.
const KEEP = 60;

function remember(key: string, row: ShareCardData | null): void {
  cards.set(key, row);
  if (cards.size <= KEEP) return;
  const oldest = cards.keys().next().value;
  if (oldest !== undefined && oldest !== key) cards.delete(oldest);
}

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
        remember(key, row);
        if (live) setData(row);
      })
      // A card that cannot be read leaves the plain link, which is what the site keeps.
      .catch(() => {
        remember(key, null);
        if (live) setData(null);
      });
    return () => { live = false; };
  }, [key]);

  if (!data) return null;
  const body = (
    <View style={[styles.card, { backgroundColor: mine ? 'rgba(255,255,255,0.16)' : theme.surface }]}>
      <View style={[styles.art, { backgroundColor: mine ? 'rgba(255,255,255,0.14)' : theme.tint }]}>
        {data.art && !data.video
          ? <Image source={{ uri: data.art }} style={styles.img} resizeMode="cover" resizeMethod="resize" />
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
  // Every page the card can be copied from has a screen in the app: a post, a reel
  // shelf and an advert all open here rather than in a browser tab.
  const open = () => {
    const inside = appPath(`${API_BASE}${target.path}`);
    if (inside) router.push(inside as never);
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
