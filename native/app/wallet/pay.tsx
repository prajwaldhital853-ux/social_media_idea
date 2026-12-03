import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import WalletShell, { Section, useWalletToast } from '../../components/WalletShell';
import PayCoins from '../../components/PayCoins';
import { useApp } from '../../lib/AppContext';
import { coinConfig, useWallet } from '../../lib/wallet';

/**
 * Buying coins, handed to the website. The desk's account, the QR code and the receipt upload
 * all live on the site's own `app/wallet/qr` page, and a purchase made inside the app would
 * be a purchase the stores take a cut of. So the app keeps the reading half of the wallet,
 * where every request, status and ledger row is its own page, and this plate is the one door
 * out: it opens the site at the QR page, where the payment and its proof are filed.
 */

export default function WalletPayPage() {
  const { theme, t } = useApp();
  const router = useRouter();
  const { toast, say, close } = useWalletToast();
  useWallet();
  const price = coinConfig().price;

  return (
    <WalletShell active="payCoins" toast={toast} onToastClose={close}>
      <Section title={t('payCoins')} note={t('coinRate', { n: price })}>
        <PayCoins onToast={say} />
      </Section>

      <Section title={t('pendingRequests')}>
        <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('payCoinsTrack')}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/wallet/requests')}
          style={({ pressed }) => [s.quiet, { borderColor: theme.line }, pressed ? { backgroundColor: theme.tint } : null]}
        >
          <Text allowFontScaling={false} style={[s.quietText, { color: theme.ink }]}>{t('requests')}</Text>
        </Pressable>
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
  // .wallet-quiet, at the width a phone gives a single action.
  quiet: { borderWidth: 1, borderRadius: 9, paddingVertical: 10, paddingHorizontal: 14, alignSelf: 'flex-start' },
  quietText: { fontSize: 13, fontWeight: '600' },
});
