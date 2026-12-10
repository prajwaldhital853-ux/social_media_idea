import { permanentRedirect } from 'next/navigation';

// Prerendering this page bakes the move into the payload instead of the response, and the
// answer that reaches a client is a 308 with no address in it: Chrome follows it because the
// router reads the payload, and anything that does not run JavaScript gets a dead end.
// Running the redirect on the request is what puts the address in the headers.
export const dynamic = 'force-dynamic';

// The two payment screens became one page, and these addresses are still in bookmarks, in
// old share links and in Google's crawl. A temporary redirect tells a crawler to keep
// coming back to a URL that will never have its own content, which is what the search
// console's "Page with redirect" rows are: the move is permanent, so say so.
export default function WalletBankPage() {
  permanentRedirect('/wallet/pay');
}
