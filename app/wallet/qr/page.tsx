import { redirect } from 'next/navigation';

export default function WalletQrPage() {
  redirect('/wallet/pay');
}
