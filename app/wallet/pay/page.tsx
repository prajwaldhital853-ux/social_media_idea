'use client';

import CoinPurchaseWizard from '@/components/CoinPurchaseWizard';
import WalletShell from '@/components/WalletShell';
import { useApp } from '@/lib/AppContext';

export default function WalletPayPage() {
  const { t } = useApp();
  return (
    <WalletShell>
      <section className="wallet-sec">
        <div className="wallet-sec-head">
          <h2>{t('payForCoins')}</h2>
          <span className="wallet-sec-note">{t('chooseMethod')}</span>
        </div>
        <CoinPurchaseWizard />
      </section>
    </WalletShell>
  );
}
