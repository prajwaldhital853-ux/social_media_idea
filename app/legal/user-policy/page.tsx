'use client';

import LegalDoc from '@/components/LegalDoc';
import { useApp } from '@/lib/AppContext';
import { LEGAL_DOCS } from '@/lib/legal';

export default function UserPolicyPage() {
  const { t } = useApp();
  return <LegalDoc title={t('userPolicy')} doc={LEGAL_DOCS['user-policy']} self="user-policy" />;
}
