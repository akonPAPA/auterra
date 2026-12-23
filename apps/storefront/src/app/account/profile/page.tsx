// Profile page: server-loads the owner projection so the form starts from verified data.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { AccountProfileForm } from '@/components/account-profile-form';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

/** Render the editable profile or an explicit unavailable state. */
export default async function AccountProfilePage() {
  const session = await readVerifiedSession();
  if (!session) redirect('/api/auth/login?returnTo=/account/profile');
  let account = null;
  try {
    ({ account } = await commerce('/auterra/account', { headers: accountHeaders(session) }));
  } catch { /* Reported below as unavailable. */ }

  return <>
    <div className="breadcrumbs"><Link href="/account">Кабинет</Link><span>/</span><span>Профиль</span></div>
    <div className="page-heading"><div><h1>Профиль</h1><p className="page-subtitle">Контакты и компания для согласования заявок. Скидку и статус меняет только менеджер.</p></div></div>
    {account
      ? <AccountProfileForm initial={{ email: account.email || '', name: account.name || '', company: account.company || '', phone: account.phone || '', whatsapp: account.whatsapp || '' }} />
      : <Alert variant="destructive"><AlertTitle>Профиль недоступен</AlertTitle><AlertDescription>Не удалось загрузить данные аккаунта. Обновите страницу позже.</AlertDescription></Alert>}
  </>;
}
