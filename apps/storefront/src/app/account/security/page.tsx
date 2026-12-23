// Password change is delegated to Keycloak; the storefront never receives or stores the password.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { KeyRound, LogOut, CheckCircle2 } from 'lucide-react';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { AccountSessions, type SessionRow } from '@/components/account-sessions';
import { Button } from '@/components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

/** Offer the two identity actions the storefront can safely perform. */
export default async function AccountSecurityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await readVerifiedSession();
  if (!session) redirect('/api/auth/login?returnTo=/account/security');
  const params = await searchParams;
  const updated = params.updated === '1';

  // Load the session list server-side so the page never renders a stale claim about active sessions.
  let sessions: SessionRow[] = [];
  try {
    const data = await commerce(`/auterra/account/sessions/list?sid=${encodeURIComponent(session.sid || '')}`, { headers: accountHeaders(session) });
    sessions = Array.isArray(data.sessions) ? data.sessions : [];
  } catch { /* The section renders its empty state; the rest of the page stays usable. */ }

  return <>
    <div className="breadcrumbs"><Link href="/account">Кабинет</Link><span>/</span><span>Безопасность</span></div>
    <div className="page-heading"><div><h1>Безопасность</h1><p className="page-subtitle">Пароль хранится только в Keycloak. Магазин не видит и не сохраняет его.</p></div></div>
    {updated ? <Alert className="mb-4"><AlertTitle><CheckCircle2 size={15} aria-hidden="true" /> Пароль обновлён</AlertTitle><AlertDescription>Новый пароль уже действует для следующих входов.</AlertDescription></Alert> : null}
    <div className="surface account-security">
      <div className="account-security-row">
        <div><h2>Пароль</h2><p className="catalog-note">Смена выполняется на защищённой странице Keycloak. После сохранения вы вернётесь в кабинет.</p></div>
        <Button asChild><Link href={`/api/auth/login?action=update_password&returnTo=${encodeURIComponent('/account/security')}`}><KeyRound size={16} data-icon="inline-start" />Изменить пароль</Link></Button>
      </div>
      <AccountSessions initial={sessions} />
      <div className="account-security-row">
        <div><h2>Выход</h2><p className="catalog-note">Завершает и сессию магазина, и сессию Keycloak на этом устройстве.</p></div>
        <Button asChild variant="outline"><Link href={`/api/auth/logout?returnTo=${encodeURIComponent('/')}`}><LogOut size={16} data-icon="inline-start" />Выйти</Link></Button>
      </div>
      <div className="account-security-row">
        <div><h2>Аккаунт</h2><p className="catalog-note">Логин: {session.email || '—'}. Email меняется только через менеджера.</p></div>
      </div>
    </div>
  </>;
}
