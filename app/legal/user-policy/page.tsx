import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LegalPage from '../LegalPage';

export const metadata: Metadata = shelfMetadata(
  '/legal/user-policy',
  'User Policy - Exposing',
  'What counts as acceptable content on Exposing, and what gets a post, a listing or an account taken down.',
);

export default function UserPolicyPage() {
  return <LegalPage self="user-policy" />;
}
