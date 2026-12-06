'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';

export default function PrivacyPage() {
  const { t } = useApp();
  return <LegalDoc title={t('privacy')} doc={LEGAL_DOCS.privacy} self="privacy" />;
}
