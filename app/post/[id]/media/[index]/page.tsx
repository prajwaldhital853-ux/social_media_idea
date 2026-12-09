import type { Metadata } from 'next';
import MediaPage from '@/components/MediaPage';
import { mediaMetadata, requireRow } from '@/lib/og';

export async function generateMetadata({
  params,
}: {
  params: { id: string; index: string };
}): Promise<Metadata> {
  return mediaMetadata(params.id, Number.parseInt(params.index, 10));
}

export default async function PostMediaRoute({ params }: { params: { id: string; index: string } }) {
  await requireRow(`/api/posts/${params.id}/`);
  const index = Number.parseInt(params.index, 10);
  return <MediaPage postId={params.id} initialIndex={Number.isFinite(index) ? index : 0} />;
}
