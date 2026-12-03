import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../lib/AppContext';
import { API_BASE } from '../lib/api';
import { coinConfig, group, useWallet } from '../lib/wallet';

/**
 * The one door out of the wallet's paying half. Both stores take a cut of anything bought
 * inside the app, so coins are bought on the website instead, at the same QR page the site
 * opens, with the desk's account and the receipt upload already there. Everything a purchase
 * does after that stays readable in the app: the request, its status, the ledger and refunds.
 */

export default function PayCoins({ onToast }: { onToast: (message: string) => void }) {
  const { me, theme, t } = useApp();
  useWallet();
  const price = coinConfig().price;
  const balance = Math.round(Number(me?.coins) || 0);

  const buy = () => {
    onToast(t('opensWeb'));
    Linking.openURL(`${API_BASE}/wallet/pay`).catch(() => { /* the toast already said it */ });
  };

  return (
    <>
      <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>{t('payCoinsSub')}</Text>
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          onPress={buy}
          style={({ pressed }) => [s.cta, { backgroundColor: theme.brand }, pressed ? { opacity: 0.9 } : null]}
        >
          <Text allowFontScaling={false} style={s.ctaText}>{t('buyCoinsPromo')}</Text>
        </Pressable>
      </View>
      <Text allowFontScaling={false} style={[s.balance, { color: theme.muted }]}>
        {`${t('balance')}: ${group(balance)} ${t('coins')} ≈ NPR ${group(balance * price)}`}
      </Text>
    </>
  );
}

const s = StyleSheet.create({
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
  // The door is the only act on the plate, so it sits centred rather than left with the text.
  row: { alignItems: 'center', paddingVertical: 4 },
  cta: {
    paddingVertical: 13, paddingHorizontal: 22, borderRadius: 10,
    minWidth: 240, alignItems: 'center',
  },
  ctaText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  balance: { fontSize: 12.5, textAlign: 'center' },
});
