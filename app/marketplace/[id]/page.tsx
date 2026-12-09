import type { Metadata } from 'next';
import { listingMetadata, requireRow } from '@/lib/og';
import ListingView from './ListingView';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  return listingMetadata(params.id);
}

export default async function ListingPage({ params }: { params: { id: string } }) {
  await requireRow(`/api/marketplace/${params.id}/`);
  return <ListingView />;
}
