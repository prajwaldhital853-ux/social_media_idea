import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import MarketShelf from './MarketShelf';

export const metadata: Metadata = shelfMetadata(
  '/marketplace',
  'Marketplace on Exposing',
  'What members are selling on Exposing, from homes and phones to bikes and clothes, across Nepal.',
);

export default function MarketplacePage() {
  return <MarketShelf />;
}
