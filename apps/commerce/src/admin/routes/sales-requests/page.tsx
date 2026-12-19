// Add a manager queue to Medusa Admin; actions use versioned server transitions and preserve the audit trail.
import { defineRouteConfig } from '@medusajs/admin-sdk';
import { Container, Heading, Button, Table, Text, Badge } from '@medusajs/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../../lib/api';
const labels: Record<string, string> = { submitted: 'Новая', in_review: 'На рассмотрении', awaiting_customer: 'Ожидает клиента', cancelled: 'Отменена', converted: 'Создан заказ' };

/** List real saved requests and allow only the transitions supported by this release. */
export default function SalesRequestsPage() {
  const [requests, setRequests] = useState<any[]>([]); const [count, setCount] = useState(0); const [offset, setOffset] = useState(0); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  /** Refresh the current request page after a mutation or explicit manager action. */
  async function refresh() { try { const data = await adminApi(`/admin/sales-requests?offset=${offset}`); setRequests(data.requests); setCount(data.count); setError(''); } catch (e) { setError((e as Error).message); } }
  useEffect(() => { void refresh(); }, [offset]);
  /** Submit the displayed version so concurrent edits produce a conflict instead of lost audit history. */
  async function transition(request: any, status: string) {
    setBusy(true); try { await adminApi(`/admin/sales-requests/${request.id}`, { method: 'POST', body: JSON.stringify({ status, version: request.version }) }); await refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <Container><div className="flex items-center justify-between"><Heading>Заявки AUTERRA</Heading><Button variant="secondary" onClick={refresh}>Обновить</Button></div><Text className="my-3">Заявка не создаёт оплату или резерв 1С.</Text>{error ? <Text className="my-3 text-ui-fg-error" role="alert">{error}</Text> : null}
    <Table><Table.Header><Table.Row><Table.HeaderCell>Заявка</Table.HeaderCell><Table.HeaderCell>Клиент</Table.HeaderCell><Table.HeaderCell>Детали</Table.HeaderCell><Table.HeaderCell>Статус / действие</Table.HeaderCell></Table.Row></Table.Header><Table.Body>{requests.map(r => <Table.Row key={r.id}><Table.Cell><div className="max-w-48 break-all text-xs">{r.id}</div><Text size="small">{new Date(r.created_at).toLocaleString('ru-RU')}</Text></Table.Cell><Table.Cell><strong>{r.customer.name}</strong><div>{r.customer.phone}</div><div>{r.customer.city} · {r.customer.delivery === 'pickup' ? 'Самовывоз' : 'Доставка'}</div><div>{r.customer.comment}</div>{r.customer.vehicle ? <div className="mt-2 text-xs"><strong>{r.customer.vehicle.kind?.toUpperCase()}: {r.customer.vehicle.identifier}</strong><div>{[r.customer.vehicle.make, r.customer.vehicle.model, r.customer.vehicle.year, r.customer.vehicle.engine].filter(Boolean).join(" · ")}</div><div>Совместимость требует проверки</div></div> : null}</Table.Cell><Table.Cell>{r.customer.requested_part ? <div>Подбор: {r.customer.requested_part}</div> : null}{r.items.map((item: any) => <div key={item.variant_id}>{item.title} × {item.quantity}</div>)}</Table.Cell><Table.Cell><Badge>{labels[r.status]}</Badge><div className="mt-3 flex flex-wrap gap-2">{r.status === 'submitted' || r.status === 'awaiting_customer' ? <Button size="small" disabled={busy} onClick={() => transition(r, 'in_review')}>В работу</Button> : null}{r.status === 'in_review' ? <Button size="small" variant="secondary" disabled={busy} onClick={() => transition(r, 'awaiting_customer')}>Ожидать клиента</Button> : null}{!['cancelled', 'converted'].includes(r.status) ? <Button size="small" variant="danger" disabled={busy} onClick={() => transition(r, 'cancelled')}>Отменить</Button> : null}</div></Table.Cell></Table.Row>)}</Table.Body></Table>
    {!requests.length ? <Text className="py-8">Заявок пока нет.</Text> : null}<div className="mt-5 flex items-center justify-end gap-3"><Text size="small">Всего: {count}</Text><Button variant="secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button><Button variant="secondary" disabled={offset + 50 >= count} onClick={() => setOffset(offset + 50)}>Далее</Button></div>
  </Container>;
}
export const config = defineRouteConfig({ label: 'Заявки AUTERRA' });
