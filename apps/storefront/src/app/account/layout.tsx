// Guard the customer cabinet at the layout level so no child page can render for a guest.
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { readVerifiedSession } from '@/lib/auth';
import { SiteShell } from '@/components/site-shell';
import { AccountNav } from '@/components/account-nav';

export const metadata = { title: 'Кабинет', robots: { index: false, follow: false } };

/** Send guests to login with a return path, then render the cabinet shell for verified customers. */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  // A revoked session must not render the cabinet, so verify against the registry.
  const session = await readVerifiedSession();
  if (!session) redirect('/api/auth/login?returnTo=/account');
  return <Suspense><SiteShell><div className="container account-shell">
    <aside className="account-side"><AccountNav /></aside>
    <div className="account-main">{children}</div>
  </div></SiteShell></Suspense>;
}
