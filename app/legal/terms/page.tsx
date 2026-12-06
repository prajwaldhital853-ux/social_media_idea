'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';

export default function TermsPage() {
  const { t } = useApp();
  return <LegalDoc title={t('terms')} doc={LEGAL_DOCS.terms} self="terms" />;
}
