// Add a manager queue to Medusa Admin; actions use versioned server transitions and preserve the audit trail.
import { defineRouteConfig } from '@medusajs/admin-sdk';
import { DocumentText } from '@medusajs/icons';
import { Container, Heading, Button, Table, Text, Badge } from '@medusajs/ui';
import { useEffect, useState } from 'react';
import { adminApi, adminBlob } from '../../lib/api';

const labels: Record<string, string> = { submitted: 'Новая', in_review: 'На рассмотрении', awaiting_customer: 'Ожидает клиента', cancelled: 'Отменена', converted: 'Создан заказ' };
const colors: Record<string, 'blue' | 'orange' | 'purple' | 'grey' | 'green'> = { submitted: 'blue', in_review: 'orange', awaiting_customer: 'purple', cancelled: 'grey', converted: 'green' };
const filters = ['', 'submitted', 'in_review', 'awaiting_customer', 'cancelled'];
const money = (value: number | null) => (value === null ? 'по запросу' : `${new Intl.NumberFormat('ru-RU').format(value)} ₸`);

/** Translate service codes into manager-facing text. */
function message(code: string) {
  switch (code) {
    case 'VERSION_CONFLICT': return 'Заявка уже изменена другим менеджером. Список обновлён.';
    case 'INVALID_TRANSITION': return 'Этот переход статуса недоступен для текущего состояния заявки.';
    default: return code;
  }
}

/** Sum the effective line totals; lines without a price stay "по запросу" and are not counted. */
function total(items: any[]) {
  const priced = items.filter((item) => item.effective_unit_price !== null);
  return { sum: priced.reduce((acc, item) => acc + item.effective_unit_price * item.quantity, 0), complete: priced.length === items.length };
}

/** Format a recording length as m:ss. */
function clock(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Load the customer's recording only when the manager asks to hear it, and release it when the row unmounts. */
function VoiceNote({ requestId, durationMs }: { requestId: string; durationMs: number }) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  async function load() {
    setLoading(true);
    setError('');
    try { setUrl(URL.createObjectURL(await adminBlob(`/admin/sales-requests/${encodeURIComponent(requestId)}/voice`))); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }

  if (url) return <audio controls autoPlay src={url} className="mt-2 w-64" aria-label={`Голосовое сообщение клиента, ${clock(durationMs)}`} />;
  return <div className="mt-2">
    <Button size="small" variant="secondary" isLoading={loading} onClick={load}>Прослушать голосовое · {clock(durationMs)}</Button>
    {error ? <Text size="xsmall" className="mt-1 text-ui-fg-error" role="alert">{error}</Text> : null}
  </div>;
}

/** List real saved requests and allow only the transitions supported by this release. */
export default function SalesRequestsPage() {
  const [requests, setRequests] = useState<any[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);

  /** Refresh the current request page after a mutation or explicit manager action. */
  async function refresh() {
    setLoading(true);
    try {
      const query = new URLSearchParams({ offset: String(offset) });
      if (filter) query.set('status', filter);
      const data = await adminApi(`/admin/sales-requests?${query}`);
      setRequests(data.requests);
      setCount(data.count);
      setError('');
    } catch (e) { setError(message((e as Error).message)); } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [offset, filter]);

  /** Submit the displayed version so concurrent edits produce a conflict instead of lost audit history. */
  async function transition(request: any, status: string) {
    if (status === 'cancelled' && !window.confirm('Отменить заявку? Клиент увидит статус «Отменена».')) return;
    setBusy(request.id);
    try {
      await adminApi(`/admin/sales-requests/${request.id}`, { method: 'POST', body: JSON.stringify({ status, version: request.version }) });
      await refresh();
    } catch (e) {
      setError(message((e as Error).message));
      await refresh();
    } finally { setBusy(''); }
  }

  return <Container>
    <div className="flex items-center justify-between">
      <Heading>Заявки AUTERRA</Heading>
      <Button variant="secondary" onClick={refresh} isLoading={loading}>Обновить</Button>
    </div>
    <Text className="my-3">Заявка не создаёт оплату или резерв 1С. Цена со скидкой зафиксирована на момент отправки.</Text>
    <div className="my-3 flex flex-wrap items-center gap-2">
      {filters.map((value) => <Button key={value || 'all'} size="small" variant={filter === value ? 'primary' : 'secondary'} onClick={() => { setOffset(0); setFilter(value); }}>
        {value ? labels[value] : 'Все'}
      </Button>)}
    </div>
    {error ? <Text className="my-3 text-ui-fg-error" role="alert">{error}</Text> : null}

    <Table>
      <Table.Header><Table.Row>
        <Table.HeaderCell>Заявка</Table.HeaderCell>
        <Table.HeaderCell>Клиент</Table.HeaderCell>
        <Table.HeaderCell>Состав</Table.HeaderCell>
        <Table.HeaderCell>Статус / действие</Table.HeaderCell>
      </Table.Row></Table.Header>
      <Table.Body>
        {requests.map((r) => {
          const sum = total(r.items);
          const last = r.history?.[r.history.length - 1];
          return <Table.Row key={r.id} className="align-top">
            <Table.Cell className="py-3 align-top">
              <div className="max-w-40 break-all font-mono text-xs">{r.id}</div>
              <Text size="xsmall">{new Date(r.created_at).toLocaleString('ru-RU')}</Text>
              <div className="mt-1 flex flex-wrap gap-1">
                {r.customer.request_type === 'fitment' ? <Badge size="2xsmall" color="purple">Подбор по VIN</Badge> : <Badge size="2xsmall">Корзина</Badge>}
                {r.customer.voice_note ? <Badge size="2xsmall" color="orange">Голосовое</Badge> : null}
                {r.registered_customer ? <Badge size="2xsmall" color="green">Клиент с аккаунтом</Badge> : <Badge size="2xsmall" color="grey">Гость</Badge>}
              </div>
            </Table.Cell>
            <Table.Cell className="py-3 align-top">
              <strong>{r.customer.name}</strong>
              <div><a className="text-ui-fg-interactive" href={`tel:${String(r.customer.phone || '').replace(/[^+\d]/g, '')}`}>{r.customer.phone}</a></div>
              <div className="text-xs">{r.customer.city} · {r.customer.delivery === 'pickup' ? 'Самовывоз' : 'Доставка'}</div>
              {r.customer.comment ? <div className="mt-1 max-w-56 text-xs italic">«{r.customer.comment}»</div> : null}
              {r.customer.vehicle ? <div className="mt-2 text-xs">
                <strong>{r.customer.vehicle.kind?.toUpperCase()}: {r.customer.vehicle.identifier}</strong>
                <div>{[r.customer.vehicle.make, r.customer.vehicle.model, r.customer.vehicle.year, r.customer.vehicle.engine].filter(Boolean).join(' · ')}</div>
                <div className="text-ui-fg-subtle">Совместимость требует проверки</div>
              </div> : null}
            </Table.Cell>
            <Table.Cell className="py-3 align-top">
              {r.customer.requested_part ? <div className="mb-1">Подбор: {r.customer.requested_part}</div> : null}
              {r.customer.voice_note ? <VoiceNote requestId={r.id} durationMs={Number(r.customer.voice_note.duration_ms) || 0} /> : null}
              {r.items.map((item: any) => <div key={item.variant_id} className="text-sm">
                {item.title}{item.article ? <span className="text-ui-fg-subtle"> · {item.article}</span> : null} × {item.quantity}
                <span className="text-ui-fg-subtle"> — {money(item.effective_unit_price)}{item.quoted_unit_price !== item.effective_unit_price && item.quoted_unit_price !== null ? <s className="ml-1">{money(item.quoted_unit_price)}</s> : null}</span>
              </div>)}
              {r.items.length ? <div className="mt-1 text-sm font-semibold">Итого: {money(sum.sum)}{sum.complete ? '' : ' + позиции по запросу'}{r.discount_percent ? ` (скидка −${r.discount_percent}%)` : ''}</div> : null}
            </Table.Cell>
            <Table.Cell className="py-3 align-top">
              <Badge color={colors[r.status]}>{labels[r.status]}</Badge>
              {last ? <Text size="xsmall" className="mt-1">{last.actor === 'customer' ? 'Клиент' : 'Менеджер'}: {new Date(last.at).toLocaleString('ru-RU')}</Text> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {r.status === 'submitted' || r.status === 'awaiting_customer' ? <Button size="small" disabled={Boolean(busy)} isLoading={busy === r.id} onClick={() => transition(r, 'in_review')}>В работу</Button> : null}
                {r.status === 'in_review' ? <Button size="small" variant="secondary" disabled={Boolean(busy)} onClick={() => transition(r, 'awaiting_customer')}>Ожидать клиента</Button> : null}
                {!['cancelled', 'converted'].includes(r.status) ? <Button size="small" variant="danger" disabled={Boolean(busy)} onClick={() => transition(r, 'cancelled')}>Отменить</Button> : null}
              </div>
            </Table.Cell>
          </Table.Row>;
        })}
      </Table.Body>
    </Table>
    {!requests.length && !loading ? <Text className="py-8">{filter ? 'Заявок с таким статусом нет.' : 'Заявок пока нет.'}</Text> : null}
    <div className="mt-5 flex items-center justify-end gap-3">
      <Text size="small">Всего: {count}</Text>
      <Button variant="secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
      <Button variant="secondary" disabled={offset + 50 >= count} onClick={() => setOffset(offset + 50)}>Далее</Button>
    </div>
  </Container>;
}
export const config = defineRouteConfig({ label: 'Заявки AUTERRA', icon: DocumentText });
