import type { Metadata } from 'next';
import PeoplePage from '@/components/PeoplePage';
import { circleMetadata, seedRow, shelfRows } from '@/lib/og';

export async function generateMetadata({ params }: { params: { username: string } }): Promise<Metadata> {
  return circleMetadata(params.username, 'following');
}

export default async function FollowingPage({ params }: { params: { username: string } }) {
  const row = await seedRow(`/api/profiles/${params.username}/`);
  const people = row ? await shelfRows(`/api/users/${params.username}/following/`) : [];
  return <PeoplePage kind="following" seedRow={row} seedPeople={people} />;
}
