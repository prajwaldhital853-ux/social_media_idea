import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { useRouter } from 'expo-router';
import WalletShell, { Section, useWalletToast } from '../../components/WalletShell';
import { RequestRows } from '../../components/WalletLists';
import { useApp } from '../../lib/AppContext';
import { askRows, isLoaded, usePaged, useWallet } from '../../lib/wallet';

/**
 * The purchases the desk has an opinion about, from `app/wallet/requests/page.tsx`. The line
 * under the heading answers the question a reader actually has while one sits unanswered —
 * when they may send another — rather than repeating the transfer instructions they already
 * followed.
 */

export default function WalletRequestsPage() {
  const { me, theme, t } = useApp();
  const router = useRouter();
  const { toast, say, close } = useWalletToast();
  useWallet();
  const seat = String(me?.id ?? '');
  const rows = askRows();
  const { limit, pending, hasMore, onScroll } = usePaged(seat, 'asks', rows.length);
  const waiting = rows.filter(r => r.status === 'pending').length;

  return (
    <WalletShell active="requests" toast={toast} onToastClose={close} onScroll={onScroll}>
      <Section
        title={t('requests')}
        note={t('addCoins')}
        onNote={() => router.push('/wallet/bank')}
      >
        <Text allowFontScaling={false} style={[s.hint, { color: theme.muted }]}>
          {waiting > 0 ? t('coinWaitingNext', { n: waiting }) : t('bankHint')}
        </Text>
        <RequestRows
          rows={rows} limit={limit} loaded={isLoaded('asks')} pending={pending} hasMore={hasMore}
          onNav={(path) => router.push(path as never)} onToast={say}
        />
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-hint
  hint: { fontSize: 13, lineHeight: 20 },
});
