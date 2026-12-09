import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LegalPage from '../LegalPage';

export const metadata: Metadata = shelfMetadata(
  '/legal/cookies',
  'Cookie and Storage Policy - Exposing',
  'Which cookies and device storage Exposing uses, what each one remembers, and how to switch the optional ones off.',
);

export default function CookiesPage() {
  return <LegalPage self="cookies" />;
}
