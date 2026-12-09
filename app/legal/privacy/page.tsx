import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LegalPage from '../LegalPage';

/** Every policy door names itself. They used to inherit the home page's title and point their
 *  `og:url` back at `/`, which is how five real pages get read as five duplicates of it. */
export const metadata: Metadata = shelfMetadata(
  '/legal/privacy',
  'Privacy Policy - Exposing',
  'How Exposing collects, stores and shares what you post, who may read it, and the choices you hold over your own account.',
);

export default function PrivacyPage() {
  return <LegalPage self="privacy" />;
}
