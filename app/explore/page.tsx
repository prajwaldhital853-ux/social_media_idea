import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import ExploreShelf from './ExploreShelf';

export const metadata: Metadata = shelfMetadata(
  '/explore',
  'Search Exposing',
  'Find posts, clips and members on Exposing, and everything the site is showing right now.',
);

export default function ExplorePage() {
  return <ExploreShelf />;
}
