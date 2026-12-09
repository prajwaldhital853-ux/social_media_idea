import type { Metadata } from 'next';
import { postMetadata, seedRow } from '@/lib/og';
import PostView from './PostView';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  return postMetadata(params.id);
}

export default async function PostPage({ params }: { params: { id: string } }) {
  // The read that 404s an absent id also carries this page's content, and a crawler is refused
  // at every door the browser would otherwise read through.
  const row = await seedRow(`/api/posts/${params.id}/`);
  return <PostView seedRow={row} />;
}
