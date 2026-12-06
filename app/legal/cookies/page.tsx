'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';

export default function CookiesPage() {
  const { t } = useApp();
  return <LegalDoc title={t('cookies')} doc={LEGAL_DOCS.cookies} self="cookies" />;
}
