'use client';
// Interactive status confirmation panel: hydrates from SSR and refreshes live via the owner-scoped BFF endpoint.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, RefreshCw, AlertCircle, XCircle, CarFront } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { formatProductLabel } from '@/lib/format-product';
import { useStore } from './store-provider';

export type PublicRequestData = {
  id: string;
  status: string;
  version: number;
  created_at: string;
  request_type: 'cart' | 'fitment';
  requested_part: string | null;
  discount_percent?: number;
  vehicle: { kind: string; identifier: string; make: string; model: string; year: string; engine: string } | null;
  items: { variant_id: string; title: string; article?: string; brand?: string; model?: string; quantity: number; quoted_unit_price: number | null; effective_unit_price?: number | null }[];
  history: { status: string; at: string; actor: 'customer' | 'manager' }[];
};

const labels: Record<string, string> = {
  submitted: 'Требует подтверждения',
  in_review: 'На рассмотрении',
  awaiting_customer: 'Ожидает ответа клиента',
  converted: 'Подтверждён · Создан заказ',
  cancelled: 'Отменена',
};

const statusGuidance: Record<string, { title: string; body: string }> = {
  submitted: { title: 'Заявка принята в очередь', body: 'Менеджер проверит цену, наличие и совместимость деталей, после чего обновит статус.' },
  in_review: { title: 'Менеджер проверяет заявку', body: 'Идёт проверка актуальных остатков, стоимости и применяемости.' },
  awaiting_customer: { title: 'Требуется ваше подтверждение', body: 'Менеджер подготовил уточнение по цене, срокам или совместимости и свяжется с вами по телефону.' },
  converted: { title: 'Условия подтверждены', body: 'Заявка переведена в заказ. Детали получения согласованы с менеджером.' },
  cancelled: { title: 'Заявка отменена', body: 'По этой заявке работа остановлена. При необходимости оформите новую заявку из каталога.' },
};

const steps: { status: string; title: string; hint: string }[] = [
  { status: 'submitted', title: 'Заявка получена', hint: 'Состав и контакты сохранены.' },
  { status: 'in_review', title: 'Проверяем цену и наличие', hint: 'Уточняем совместимость и сроки.' },
  { status: 'awaiting_customer', title: 'Подтверждение с клиентом', hint: 'Согласуем условия и стоимость.' },
  { status: 'converted', title: 'Заказ подтверждён', hint: 'Передано на выдачу или доставку.' },
];

/** Map current workflow status to the linear confirmation timeline index. */
function progress(status: string) {
  const index = steps.findIndex((step) => step.status === status);
  return index < 0 ? -1 : index;
}

/** Render a live-refreshable status confirmation view with step timeline, vehicle details and audit history. */
export function RequestStatusPanel({ initial }: { initial: PublicRequestData }) {
  const [request, setRequest] = useState<PublicRequestData>(initial);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [checkedAt, setCheckedAt] = useState<string>('');
  const { rememberRequest } = useStore();

  useEffect(() => {
    const summary = request.request_type === 'fitment'
      ? `Подбор: ${request.requested_part || request.vehicle?.identifier || 'по VIN'}`
      : request.items[0]
        ? formatProductLabel({ title: request.items[0].title, article: request.items[0].article, model: request.items[0].model, brand: request.items[0].brand })
        : 'Заявка';
    rememberRequest({ id: request.id, created_at: request.created_at, type: request.request_type, summary });
  }, [request.id, request.created_at, request.request_type, request.requested_part, request.vehicle?.identifier, request.items, rememberRequest]);

  async function refreshStatus() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError('');
    try {
      const response = await fetch(`/api/requests/${encodeURIComponent(request.id)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok || !data.request) throw new Error(data.message || 'Не удалось обновить статус');
      setRequest(data.request);
      setCheckedAt(new Date().toLocaleTimeString('ru-KZ'));
    } catch (e) {
      setRefreshError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const current = progress(request.status);
  const cancelled = request.status === 'cancelled';
  const guidance = statusGuidance[request.status] || statusGuidance.submitted;
  const StatusIcon = request.status === 'converted' ? CheckCircle2 : cancelled ? XCircle : request.status === 'awaiting_customer' ? AlertCircle : Clock;

  return <>
    <div className="status-header">
      <div>
        <h1>Заявка сохранена</h1>
        <p className="mt-2 break-all text-sm text-muted-foreground">Номер: {request.id}</p>
      </div>
      <Badge variant={cancelled ? 'destructive' : request.status === 'converted' ? 'default' : 'secondary'} className="status-pill">
        <StatusIcon size={14} aria-hidden="true" />
        {labels[request.status] || request.status}
      </Badge>
    </div>

    <Alert className="my-5">
      <StatusIcon className="size-4" />
      <AlertTitle>{guidance.title}</AlertTitle>
      <AlertDescription>{guidance.body} Цена, наличие и условия получения требуют подтверждения. Оплата не выполнялась.</AlertDescription>
    </Alert>

    {refreshError ? <Alert variant="destructive" className="mb-5"><AlertTitle>Не удалось обновить</AlertTitle><AlertDescription>{refreshError}</AlertDescription></Alert> : null}

    {cancelled ? null : <ol className="status-timeline" aria-label="Этапы подтверждения заявки">
      {steps.map((step, index) => <li key={step.status} data-state={index < current ? 'done' : index === current ? 'current' : 'todo'}>
        <strong>{step.title}</strong>
        <span>{step.hint}</span>
      </li>)}
    </ol>}

    {request.vehicle ? <section className="status-vehicle" aria-label="Автомобиль из заявки">
      <h2><CarFront size={18} className="inline mr-2 text-primary" />Автомобиль</h2>
      <dl className="detail-specs">
        <dt>{request.vehicle.kind === 'frame' ? 'FRAME' : 'VIN'}</dt><dd>{request.vehicle.identifier}</dd>
        {request.vehicle.make ? <><dt>Марка</dt><dd>{request.vehicle.make}</dd></> : null}
        {request.vehicle.model ? <><dt>Модель</dt><dd>{request.vehicle.model}</dd></> : null}
        {request.vehicle.year ? <><dt>Год</dt><dd>{request.vehicle.year}</dd></> : null}
        {request.vehicle.engine ? <><dt>Двигатель</dt><dd>{request.vehicle.engine}</dd></> : null}
      </dl>
      <p className="catalog-note">Совместимость подтверждает менеджер, а не автоматическая проверка.</p>
    </section> : null}

    {request.requested_part ? <p className="my-4"><strong>Запрос на подбор:</strong> {request.requested_part}</p> : null}
    {request.items.length ? <section className="status-items" aria-label="Состав заявки">
      <h2>Состав заявки{request.discount_percent ? ` · скидка −${request.discount_percent}%` : ''}</h2>
      <ul className="checkout-items">{request.items.map((item) => {
        const unit = item.effective_unit_price ?? item.quoted_unit_price;
        return <li key={item.variant_id}>
          <span>{formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand })} × {item.quantity}</span>
          <strong>{unit === null ? 'Цена по запросу' : `${(unit * item.quantity).toLocaleString('ru-KZ')} ₸`}</strong>
        </li>;
      })}</ul>
    </section> : null}

    {request.history.length ? <section className="status-history" aria-label="История подтверждений">
      <h2>История статусов</h2>
      <ul>{request.history.map((event, index) => <li key={`${event.status}-${index}`}>
        <span><strong>{labels[event.status] || event.status}</strong> · {event.actor === 'customer' ? 'Клиент' : 'Менеджер'}</span>
        <time dateTime={event.at}>{new Date(event.at).toLocaleString('ru-KZ')}</time>
      </li>)}</ul>
    </section> : null}

    <div className="mt-6 flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={refreshing} onClick={refreshStatus}>
        <RefreshCw size={15} className={refreshing ? 'search-spinner' : ''} data-icon="inline-start" />
        {refreshing ? 'Проверяем…' : 'Обновить статус'}
      </Button>
      <Button asChild><Link href="/">Вернуться в каталог</Link></Button>
      {checkedAt ? <span className="text-xs text-muted-foreground">Проверено в {checkedAt}</span> : null}
    </div>
  </>;
}
