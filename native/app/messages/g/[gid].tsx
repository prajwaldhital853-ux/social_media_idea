import { useLocalSearchParams } from 'expo-router';
import ChatThreadView from '../../../components/chat/ThreadView';

/**
 * One room's thread. The same screen a pair uses, filed under `g<pk>` rather than under a
 * member, because a crowd sends the same words and answers the same gestures — what it
 * adds is a name over every bubble and a door on its own page.
 */
export default function GroupThreadScreen() {
  const params = useLocalSearchParams<{ gid: string }>();
  return <ChatThreadView roomId={String(params.gid || '')} />;
}
