import React from 'react';
import { StyleSheet, Text } from 'react-native';
import CoinRequestForm from '../../components/CoinRequestForm';
import WalletShell, { Section, useWalletToast } from '../../components/WalletShell';
import { useApp } from '../../lib/AppContext';

/**
 * Buying coins by scanning, from `app/wallet/qr/page.tsx`. Same order form as the bank
 * door: only the detail the buyer is shown differs, and a desk that publishes no QR gets
 * the demo code the site draws, which is a picture of one, not a payment address.
 */

export default function WalletQrPage() {
  const { theme, t } = useApp();
  const { toast, say, close } = useWalletToast();

  return (
    <WalletShell active="qrPay" toast={toast} onToastClose={close}>
      <Section title={t('qrPay')} note={t('chooseMethod')}>
        <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('payQrSub')}</Text>
        <CoinRequestForm method="qr" onToast={say} />
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
});
