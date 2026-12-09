import type { Metadata } from 'next';
import AppShell from '@/components/AppShell';
import Feed from '@/components/Feed';
import { shelfMetadata, shelfRows } from '@/lib/og';

export const metadata: Metadata = shelfMetadata(
  '/',
  'Exposing',
  'See it. Share it. Exposing. Photos, clips and stories from your corner of the world.',
);

export default async function FeedPage() {
  const rows = await shelfRows('/api/feed/');
  return (
    <AppShell paintServer>
      <Feed seedRows={rows} />
    </AppShell>
  );
}
