import type { Metadata } from 'next';
import PeoplePage from '@/components/PeoplePage';
import { circleMetadata, seedRow, shelfRows } from '@/lib/og';

export async function generateMetadata({ params }: { params: { username: string } }): Promise<Metadata> {
  return circleMetadata(params.username, 'followers');
}

export default async function FollowersPage({ params }: { params: { username: string } }) {
  // The 404 lives in `seedRow`, and it matters: an invented handle used to answer 200 with an
  // empty column, which is the soft 404 the search console counts against the whole site.
  const row = await seedRow(`/api/profiles/${params.username}/`);
  const people = row ? await shelfRows(`/api/users/${params.username}/followers/`) : [];
  return <PeoplePage kind="followers" seedRow={row} seedPeople={people} />;
}
