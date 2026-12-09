import type { Metadata } from 'next';
import ReelsFeed from '@/components/ReelsFeed';
import { shelfMetadata, shelfRows } from '@/lib/og';

export const metadata: Metadata = shelfMetadata(
  '/video',
  'Reels on Exposing',
  'Short clips from Exposing members, one after another, from every corner of Nepal.',
);

export default async function VideoPage() {
  const rows = await shelfRows('/api/feed/?media=video');
  return <ReelsFeed seedRows={rows} />;
}
