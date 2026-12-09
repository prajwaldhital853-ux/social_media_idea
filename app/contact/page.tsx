import type { Metadata } from 'next';
import { shelfMetadata } from '@/lib/og';
import ContactBody from './ContactBody';

export const metadata: Metadata = shelfMetadata(
  '/contact',
  'Contact Exposing',
  'Where to send a complaint about content, a question about a coin purchase, or a report about an account on Exposing.',
);

export default function ContactPage() {
  return <ContactBody />;
}
