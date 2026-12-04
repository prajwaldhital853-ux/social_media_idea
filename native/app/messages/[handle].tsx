import { useLocalSearchParams } from 'expo-router';
import ChatThreadView from '../../components/chat/ThreadView';

/**
 * One pair's thread, addressed by the other person's handle.
 *
 * The screen itself lives in `components/chat/ThreadView`, shared with a room's page for
 * the same reason the site shares one `ChatThread` component: the column, the composer and
 * the keyboard band were tuned against a real phone, and a second copy of that lift is a
 * second thing to get wrong. All this route decides is which drawer to open.
 *
 * `?seed=` and `?promo=` arrive from an advert's "Message now" button, exactly as they do
 * on the web: the sentence fills the composer for the reader to send, and the campaign is
 * spent on the first message that actually leaves it.
 */
export default function ChatScreen() {
  const params = useLocalSearchParams<{ handle: string; seed?: string; promo?: string }>();
  return <ChatThreadView handle={String(params.handle || '')} seed={params.seed} promo={params.promo} />;
}
