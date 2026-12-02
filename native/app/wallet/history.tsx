import React from 'react';
import { useRouter } from 'expo-router';
import WalletShell, { Figures, Section, useWalletToast } from '../../components/WalletShell';
import { LedgerRows } from '../../components/WalletLists';
import { useApp } from '../../lib/AppContext';
import {
  balanceOf, coinConfig, group, isLoaded, ledgerRows, usePaged, useWallet,
} from '../../lib/wallet';

/**
 * Every coin that moved, from `app/wallet/history/page.tsx`. The three figures answer for
 * the whole ledger the seat has read, not the page on screen: credits and debits summed,
 * and the balance the header says the same number as.
 */

export default function WalletHistoryPage() {
  const { me, t } = useApp();
  const router = useRouter();
  const { toast, say, close } = useWalletToast();
  useWallet();
  const seat = String(me?.id ?? '');
  const rows = ledgerRows();
  const { limit, pending, hasMore, onScroll } = usePaged(seat, 'ledger', rows.length);
  const added = rows.filter(l => l.delta > 0).reduce((sum, l) => sum + l.delta, 0);
  const used = rows.filter(l => l.delta < 0).reduce((sum, l) => sum - l.delta, 0);

  return (
    <WalletShell active="history" toast={toast} onToastClose={close} onScroll={onScroll}>
      <Section title={t('history')} note={t('coinRate', { n: coinConfig().price })}>
        <Figures rows={[
          { value: `+${group(added)}`, label: t('coins'), tone: 'in' },
          { value: `−${group(used)}`, label: t('spent'), tone: 'out' },
          { value: String(balanceOf(me ?? null)), label: t('balance') },
        ]} />
        <LedgerRows
          rows={rows} limit={limit} loaded={isLoaded('ledger')} pending={pending} hasMore={hasMore}
          onNav={(path) => router.push(path as never)} onToast={say}
        />
      </Section>
    </WalletShell>
  );
}
