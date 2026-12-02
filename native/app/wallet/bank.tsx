import React from 'react';
import { StyleSheet, Text } from 'react-native';
import CoinRequestForm from '../../components/CoinRequestForm';
import WalletShell, { Section, useWalletToast } from '../../components/WalletShell';
import { useApp } from '../../lib/AppContext';

/**
 * Buying coins with a bank transfer, from `app/wallet/bank/page.tsx`. The page is one
 * section: the desk's own account details, and the order form that carries the reference
 * the seat has to copy.
 */

export default function WalletBankPage() {
  const { theme, t } = useApp();
  const { toast, say, close } = useWalletToast();

  return (
    <WalletShell active="bankTransfer" toast={toast} onToastClose={close}>
      <Section title={t('bankTransfer')} note={t('chooseMethod')}>
        <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('payBankSub')}</Text>
        <CoinRequestForm method="bank" onToast={say} />
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
});
