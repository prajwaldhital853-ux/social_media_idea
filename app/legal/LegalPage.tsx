'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';
import type { LegalDocId } from '@/lib/legal';

/** The words each door is headed with live in the site's own dictionary, so the route only has
 *  to name which policy it is. */
const LABELS: Record<LegalDocId, 'terms' | 'privacy' | 'userPolicy' | 'cookies' | 'refundPolicy'> = {
  terms: 'terms',
  privacy: 'privacy',
  'user-policy': 'userPolicy',
  cookies: 'cookies',
  'refund-policy': 'refundPolicy',
};

/** The one body all five policy doors share. Each route keeps its own server page so it can
 *  name itself to a crawler, and hands the wording, the reader's language and the desk copy
 *  down here. */
export default function LegalPage({ self }: { self: LegalDocId }) {
  const { t } = useApp();
  return <LegalDoc title={t(LABELS[self])} doc={LEGAL_DOCS[self]} self={self} />;
}
