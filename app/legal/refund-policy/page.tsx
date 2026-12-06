'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';

export default function RefundPolicyPage() {
  const { t } = useApp();
  return <LegalDoc title={t('refundPolicy')} doc={LEGAL_DOCS['refund-policy']} self="refund-policy" />;
}
