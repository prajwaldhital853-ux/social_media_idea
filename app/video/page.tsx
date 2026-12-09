import type { Metadata } from 'next';
import ReelsFeed from '@/components/ReelsFeed';
import { shelfMetadata } from '@/lib/og';

export const metadata: Metadata = shelfMetadata(
  '/video',
  'Reels on Exposing',
  'Short clips from Exposing members, one after another, from every corner of Nepal.',
);

export default function VideoPage() {
  return <ReelsFeed />;
}
