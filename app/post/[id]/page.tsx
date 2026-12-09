import type { Metadata } from 'next';
import { postMetadata, requireRow } from '@/lib/og';
import PostView from './PostView';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  return postMetadata(params.id);
}

export default async function PostPage({ params }: { params: { id: string } }) {
  await requireRow(`/api/posts/${params.id}/`);
  return <PostView />;
}
