import type { Metadata } from 'next';
import ReelsFeed from '@/components/ReelsFeed';
import { reelMetadata, reelPostId, seedRow } from '@/lib/og';

export async function generateMetadata({ params }: { params: { key: string } }): Promise<Metadata> {
  return reelMetadata(params.key);
}

export default async function ReelAtPage({ params }: { params: { key: string } }) {
  // The read that decides whether this clip exists also hands the shelf its first slide, so a
  // crawler opened on this address lands on the clip it asked for rather than an empty box.
  const row = await seedRow(`/api/posts/${reelPostId(params.key)}/`);
  return <ReelsFeed initialKey={params.key} seedRows={row ? [row] : []} />;
}
