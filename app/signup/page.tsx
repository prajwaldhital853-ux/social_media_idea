import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import SignupBody from './SignupBody';

export const metadata: Metadata = shelfMetadata(
  '/signup',
  'Join Exposing',
  'Create an Exposing account to post photos and clips, follow people across Nepal, and buy or sell on the marketplace.',
);

export default function SignupPage() {
  return <SignupBody />;
}
