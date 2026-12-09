import type { Metadata } from 'next';
import { profileMetadata, seedRow, shelfRows } from '@/lib/og';
import ProfileView from './ProfileView';

export async function generateMetadata({ params }: { params: { username: string } }): Promise<Metadata> {
  return profileMetadata(params.username);
}

export default async function ProfilePage({ params }: { params: { username: string } }) {
  const row = await seedRow(`/api/profiles/${params.username}/`);
  const posts = row ? await shelfRows(`/api/posts/?author=${encodeURIComponent(params.username)}`) : [];
  return <ProfileView seedRow={row} seedPosts={posts} />;
}
