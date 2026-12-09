import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import LoginBody from './LoginBody';

/** The sign-in door used to arrive wearing the home page's title, which reads to a search
 *  engine as one more copy of `/`. Naming it costs nothing and stops the four doors
 *  (login, signup, contact, legal) from being duplicates of the page they all point at. */
export const metadata: Metadata = shelfMetadata(
  '/login',
  'Sign in to Exposing',
  'Sign in to Exposing to pick up the feed you follow, post your own photos and clips, and answer messages.',
);

export default function LoginPage() {
  return <LoginBody />;
}
