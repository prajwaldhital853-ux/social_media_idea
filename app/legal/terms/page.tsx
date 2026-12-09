import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LegalPage from '../LegalPage';

export const metadata: Metadata = shelfMetadata(
  '/legal/terms',
  'Terms of Service - Exposing',
  'The terms that bind an account on Exposing: what you may post, what the moderators may remove, and how a dispute is handled.',
);

export default function TermsPage() {
  return <LegalPage self="terms" />;
}
