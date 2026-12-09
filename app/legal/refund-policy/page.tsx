import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LegalPage from '../LegalPage';

export const metadata: Metadata = shelfMetadata(
  '/legal/refund-policy',
  'Refund Policy - Exposing',
  'How digital coin purchases on Exposing are refunded, what is refundable, and how long a refund takes to reach your bank.',
);

export default function RefundPolicyPage() {
  return <LegalPage self="refund-policy" />;
}
