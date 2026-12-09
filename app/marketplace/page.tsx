import type { Metadata } from 'next';
import { anonRead, shelfMetadata } from '@/lib/og';
import MarketShelf from './MarketShelf';

export const metadata: Metadata = shelfMetadata(
  '/marketplace',
  'Marketplace on Exposing',
  'What members are selling on Exposing, from homes and phones to bikes and clothes, across Nepal.',
);

/**
 * The shelf's first page is read here, on the server, so the HTML a crawler is handed carries
 * the listings themselves.
 *
 * It used to arrive empty: the shell paints nothing until the browser has mounted, so Google
 * was given a document with three words and no links, and answered "Page cannot be indexed:
 * Soft 404" however good the rendered page looked. A read that fails costs nothing, because
 * the browser still pulls the list for itself a moment later.
 */
export default async function MarketplacePage() {
  const page = await anonRead('/api/marketplace/');
  const rows = Array.isArray(page?.results) ? page.results : [];
  return <MarketShelf seedRows={rows} />;
}
