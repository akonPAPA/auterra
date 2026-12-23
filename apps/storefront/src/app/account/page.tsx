// Account overview: the customer sees their own discount and profile summary, never the raw identity.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BadgePercent, Building2, Phone, MessageCircle, ClipboardList, ShieldCheck } from 'lucide-react';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

const statusLabels: Record<string, string> = { pending: 'Проверяется менеджером', active: 'Активен', blocked: 'Заблокирован' };

/** Load the owner projection; a failure is shown as an explicit unavailable state, not an empty account. */
async function loadAccount() {
  const session = await readVerifiedSession();
  if (!session) return { session: null, account: null, failed: false };
  try {
    const { account } = await commerce('/auterra/account', { headers: accountHeaders(session) });
    return { session, account, failed: false };
  } catch {
    return { session, account: null, failed: true };
  }
}

/** Summarize the discount, company details and next actions. */
export default async function AccountOverviewPage() {
  const { session, account, failed } = await loadAccount();
  if (!session) redirect('/api/auth/login?returnTo=/account');

  return <>
    <div className="page-heading"><div>
      <h1>Здравствуйте, {account?.name || session.name || 'клиент'}</h1>
      <p className="page-subtitle">Ваш кабинет AUTERRA: персональные условия, заявки и данные компании.</p>
    </div>{account ? <Badge variant={account.status === 'active' ? 'default' : 'secondary'}>{statusLabels[account.status] || 'Проверяется'}</Badge> : null}</div>

    {failed ? <Alert variant="destructive"><AlertTitle>Кабинет временно недоступен</AlertTitle><AlertDescription>Не удалось загрузить данные аккаунта. Обновите страницу через некоторое время.</AlertDescription></Alert> : null}

    {account ? <div className="account-grid">
      <section className="surface account-discount-card" aria-label="Персональная скидка">
        <div className="account-discount-head"><BadgePercent size={20} aria-hidden="true" /><h2>Персональная скидка</h2></div>
        <p className="account-discount-value">{account.discount_percent > 0 ? `−${account.discount_percent}%` : 'Пока не назначена'}</p>
        <p className="catalog-note">{account.discount_percent > 0
          ? 'Скидка применяется к публичным ценам каталога и фиксируется в момент отправки заявки.'
          : 'Менеджер назначит скидку после проверки компании и условий работы. До этого действуют публичные цены.'}</p>
        <Button asChild variant="outline"><Link href="/account/requests">Мои заявки</Link></Button>
      </section>

      <section className="surface" aria-label="Данные аккаунта">
        <h2 className="text-lg font-semibold mb-4">Данные аккаунта</h2>
        <dl className="detail-specs">
          <dt>Email</dt><dd>{account.email || '—'}</dd>
          <dt><Building2 size={14} aria-hidden="true" /> Компания</dt><dd>{account.company || 'Не указана'}</dd>
          <dt><Phone size={14} aria-hidden="true" /> Телефон</dt><dd>{account.phone || 'Не указан'}</dd>
          <dt><MessageCircle size={14} aria-hidden="true" /> WhatsApp</dt><dd>{account.whatsapp || 'Не указан'}</dd>
        </dl>
        <div className="account-actions">
          <Button asChild variant="outline"><Link href="/account/profile">Изменить данные</Link></Button>
          <Button asChild variant="ghost"><Link href="/account/security">Безопасность</Link></Button>
        </div>
      </section>

      <section className="surface account-quick" aria-label="Быстрые действия">
        <h2 className="text-lg font-semibold mb-4">Быстрые действия</h2>
        <ul className="account-quick-list">
          <li><ClipboardList size={16} aria-hidden="true" /><Link href="/account/requests">История заявок и статусы</Link></li>
          <li><ShieldCheck size={16} aria-hidden="true" /><Link href="/account/security">Сменить пароль и выйти</Link></li>
          <li><BadgePercent size={16} aria-hidden="true" /><Link href="/">Каталог с вашими ценами</Link></li>
        </ul>
      </section>
    </div> : null}
  </>;
}
