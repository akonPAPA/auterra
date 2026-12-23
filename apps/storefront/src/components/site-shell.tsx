// Server wrapper for the storefront shell: resolves the signed-in customer once per request.
// Pages that render the shell are therefore dynamic, which is already the case for catalog and account routes.
import { cache } from 'react';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { SiteShellClient } from './site-shell-client';
import type { AccountSummary } from './account-widget';

/** Read a display-only account summary; failures degrade to the guest header instead of breaking the page. */
const resolveAccount = cache(async (): Promise<AccountSummary> => {
  const session = await readVerifiedSession();
  if (!session) return null;
  try {
    const { account } = await commerce('/auterra/account', { headers: accountHeaders(session) });
    if (!account) return null;
    return {
      name: String(account.name || session.name || '').slice(0, 120),
      email: String(account.email || session.email || '').slice(0, 200),
      discount_percent: Number(account.discount_percent) > 0 ? Math.min(50, Math.trunc(Number(account.discount_percent))) : 0,
    };
  } catch {
    // A signed-in session without a reachable account still shows the guest entry point, never a fake discount.
    return null;
  }
});

/** Compose the public storefront shell with the server-resolved account summary. */
export async function SiteShell({ children }: { children: React.ReactNode }) {
  const account = await resolveAccount();
  return <SiteShellClient account={account}>{children}</SiteShellClient>;
}
