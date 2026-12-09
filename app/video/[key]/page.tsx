import type { Metadata } from 'next';
import ReelsFeed from '@/components/ReelsFeed';
import { reelMetadata, reelPostId, requireRow } from '@/lib/og';

export async function generateMetadata({ params }: { params: { key: string } }): Promise<Metadata> {
  return reelMetadata(params.key);
}

export default async function ReelAtPage({ params }: { params: { key: string } }) {
  await requireRow(`/api/posts/${reelPostId(params.key)}/`);
  return <ReelsFeed initialKey={params.key} />;
}
