import type { Metadata } from 'next';
import { profileMetadata, requireRow } from '@/lib/og';
import ProfileView from './ProfileView';

export async function generateMetadata({ params }: { params: { username: string } }): Promise<Metadata> {
  return profileMetadata(params.username);
}

export default async function ProfilePage({ params }: { params: { username: string } }) {
  await requireRow(`/api/profiles/${params.username}/`);
  return <ProfileView />;
}
