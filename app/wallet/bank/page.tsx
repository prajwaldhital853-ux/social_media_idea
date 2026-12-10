import { permanentRedirect } from 'next/navigation';

// The two payment screens became one page, and these addresses are still in bookmarks, in
// old share links and in Google's crawl. A temporary redirect tells a crawler to keep
// coming back to a URL that will never have its own content, which is what the search
// console's "Page with redirect" rows are: the move is permanent, so say so.
export default function WalletBankPage() {
  permanentRedirect('/wallet/pay');
}
