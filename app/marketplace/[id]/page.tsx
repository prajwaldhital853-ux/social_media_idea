import type { Metadata } from 'next';
import { listingMetadata, seedRow } from '@/lib/og';
import ListingView from './ListingView';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  return listingMetadata(params.id);
}

export default async function ListingPage({ params }: { params: { id: string } }) {
  // The read that 404s an absent id also carries this page's listing, and a crawler is refused
  // at every door the browser reads through.
  const row = await seedRow(`/api/marketplace/${params.id}/`);
  return <ListingView seedRow={row} />;
}
