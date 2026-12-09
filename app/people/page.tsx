import type { Metadata } from 'next';
import { shelfMetadata, shelfRows } from '@/lib/og';
import PeopleShelf from './PeopleShelf';

export const metadata: Metadata = shelfMetadata(
  '/people',
  'People on Exposing',
  'Accounts to follow on Exposing, and the profiles the site suggests from the people you already follow.',
);

export default async function PeoplePage() {
  const rows = await shelfRows(`/api/users/suggested/?limit=60`);
  return <PeopleShelf seedRows={rows} />;
}
