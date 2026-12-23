// Request history for the signed-in customer, server-rendered from the trusted projection.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { formatProductLabel } from '@/lib/format-product';
import { formatTenge } from '@/lib/pricing';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '@/components/ui/empty';

const statusLabels: Record<string, string> = { submitted: 'Новая', in_review: 'На рассмотрении', awaiting_customer: 'Ожидает вас', converted: 'Согласована', cancelled: 'Отменена' };

type RequestRow = {
  id: string;
  status: string;
  created_at: string;
  discount_percent: number;
  request_type: 'cart' | 'fitment';
  requested_part: string | null;
  items: { title: string; article: string; brand: string; model: string; quantity: number; effective_unit_price: number | null }[];
};

/** Render a bounded list with an explicit empty state. */
export default async function AccountRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await readVerifiedSession();
  if (!session) redirect('/api/auth/login?returnTo=/account/requests');
  const params = await searchParams;
  const offset = Math.max(0, Math.floor(Number(typeof params.offset === 'string' ? params.offset : 0) || 0));
  let rows: RequestRow[] = [];
  let count = 0;
  let failed = false;
  try {
    const data = await commerce(`/auterra/account/requests?offset=${offset}`, { headers: accountHeaders(session) });
    rows = data.requests || [];
    count = data.count || 0;
  } catch { failed = true; }

  return <>
    <div className="breadcrumbs"><Link href="/account">Кабинет</Link><span>/</span><span>Мои заявки</span></div>
    <div className="page-heading"><div><h1>Мои заявки</h1><p className="page-subtitle">Статусы, состав и зафиксированная скидка на момент отправки.</p></div><span className="toolbar-count">Всего: {count}</span></div>

    {failed ? <Alert variant="destructive"><AlertTitle>История недоступна</AlertTitle><AlertDescription>Не удалось загрузить заявки. Обновите страницу позже.</AlertDescription></Alert> : null}

    {rows.length ? <ul className="account-request-list">{rows.map((request) => <li key={request.id} className="surface account-request">
      <div className="account-request-head">
        <div>
          <Link href={`/requests/${request.id}`} className="account-request-id">{request.id.slice(0, 12)}…</Link>
          <span className="account-request-date">{new Date(request.created_at).toLocaleString('ru-KZ')}</span>
        </div>
        <div className="account-request-badges">
          <Badge variant={request.status === 'cancelled' ? 'secondary' : 'default'}>{statusLabels[request.status] || request.status}</Badge>
          {request.discount_percent > 0 ? <Badge variant="outline">Скидка −{request.discount_percent}%</Badge> : null}
        </div>
      </div>
      {request.request_type === 'fitment' && request.requested_part ? <p className="account-request-part">Подбор: {request.requested_part}</p> : null}
      {request.items.length ? <ul className="account-request-items">
        {request.items.map((item, index) => <li key={`${request.id}-${index}`}>
          <span>{formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand })}</span>
          <span>{item.quantity} шт. · {formatTenge(item.effective_unit_price)}</span>
        </li>)}
      </ul> : null}
    </li>)}</ul> : (!failed ? <Empty><EmptyHeader><EmptyTitle>Заявок пока нет</EmptyTitle><EmptyDescription>Отправьте заявку из каталога или подберите деталь по VIN.</EmptyDescription></EmptyHeader><Button asChild><Link href="/">Перейти в каталог</Link></Button></Empty> : null)}

    {count > 20 ? <nav className="pagination" aria-label="Страницы заявок">
      <Button asChild variant="outline" size="sm" aria-disabled={offset === 0}><Link href={`/account/requests?offset=${Math.max(0, offset - 20)}`}>Назад</Link></Button>
      <Button asChild variant="outline" size="sm" aria-disabled={offset + 20 >= count}><Link href={`/account/requests?offset=${offset + 20}`}>Далее</Link></Button>
    </nav> : null}
  </>;
}
