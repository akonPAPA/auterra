// Manager moderation queue for product reviews: publish or reject with a reason the author will see.
// Decisions are versioned, so two managers cannot silently overwrite each other.
import { defineRouteConfig } from '@medusajs/admin-sdk';
import { ChatBubbleLeftRight } from '@medusajs/icons';
import { Container, Heading, Button, Table, Text, Badge, Input } from '@medusajs/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../../lib/api';

type Status = 'pending' | 'approved' | 'rejected';
const tabs: { value: Status; label: string }[] = [
  { value: 'pending', label: 'На модерации' },
  { value: 'approved', label: 'Опубликованы' },
  { value: 'rejected', label: 'Отклонены' },
];
const badgeColor: Record<Status, 'orange' | 'green' | 'red'> = { pending: 'orange', approved: 'green', rejected: 'red' };
const statusLabel: Record<Status, string> = { pending: 'На модерации', approved: 'Опубликован', rejected: 'Отклонён' };
const quickReasons = ['Нет информации о товаре', 'Реклама или контакты', 'Оскорбительный текст', 'Отзыв о другом товаре'];

/** Translate service codes into manager-facing text. */
function message(code: string) {
  switch (code) {
    case 'VERSION_CONFLICT': return 'Отзыв уже изменён (автором или другим менеджером). Список обновлён — проверьте ещё раз.';
    case 'REJECTION_REASON_REQUIRED': return 'Укажите причину отклонения — её увидит автор.';
    case 'NOT_FOUND': return 'Отзыв удалён автором.';
    default: return code;
  }
}

function stars(rating: number) {
  return '★★★★★'.slice(0, rating) + '☆☆☆☆☆'.slice(0, 5 - rating);
}

function editCount(review: { history?: Array<{ action?: string }> }) {
  return review.history?.filter((entry) => entry.action === 'edited').length ?? 0;
}

/** Render the queue with per-row decision controls. */
export default function ProductReviewsPage() {
  const [status, setStatus] = useState<Status>('pending');
  const [reviews, setReviews] = useState<any[]>([]);
  const [totals, setTotals] = useState<Record<Status, number>>({ pending: 0, approved: 0, rejected: 0 });
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  /** Reload the current tab after a decision or an explicit refresh. */
  async function refresh() {
    setLoading(true);
    try {
      const data = await adminApi(`/admin/reviews?${new URLSearchParams({ status, offset: String(offset) })}`);
      setReviews(data.reviews);
      setCount(data.count);
      setTotals(data.totals);
      setReasons(Object.fromEntries(data.reviews.map((review: any) => [review.id, review.moderation_note || ''])));
      setError('');
    } catch (e) { setError(message((e as Error).message)); } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [status, offset]);

  /** Send one versioned decision; on conflict reload instead of retrying blindly. */
  async function decide(review: any, decision: 'approved' | 'rejected') {
    const note = decision === 'rejected' ? (reasons[review.id] || '').trim() : '';
    if (decision === 'rejected' && note.length < 3) { setError(message('REJECTION_REASON_REQUIRED')); return; }
    setBusy(review.id); setError('');
    try {
      await adminApi(`/admin/reviews/${review.id}`, { method: 'POST', body: JSON.stringify({ status: decision, note, version: review.version }) });
      await refresh();
    } catch (e) {
      setError(message((e as Error).message));
      if (['VERSION_CONFLICT', 'NOT_FOUND'].includes((e as Error).message)) await refresh();
    } finally { setBusy(''); }
  }

  return <Container>
    <div className="flex items-center justify-between">
      <Heading>Отзывы о товарах</Heading>
      <Button variant="secondary" onClick={refresh} isLoading={loading}>Обновить</Button>
    </div>
    <Text className="my-3">Отзыв виден на сайте только после публикации. Изменённый автором отзыв возвращается в очередь. Причину отклонения видит автор в личном кабинете.</Text>
    <div className="my-3 flex flex-wrap items-center gap-2">
      {tabs.map((tab) => <Button key={tab.value} size="small" variant={status === tab.value ? 'primary' : 'secondary'} onClick={() => { setOffset(0); setStatus(tab.value); }}>
        {tab.label} · {totals[tab.value] ?? 0}
      </Button>)}
    </div>
    {error ? <Text className="my-3 text-ui-fg-error" role="alert">{error}</Text> : null}

    <Table>
      <Table.Header><Table.Row>
        <Table.HeaderCell>Товар и автор</Table.HeaderCell>
        <Table.HeaderCell>Отзыв</Table.HeaderCell>
        <Table.HeaderCell>Решение</Table.HeaderCell>
      </Table.Row></Table.Header>
      <Table.Body>
        {reviews.map((review) => <Table.Row key={review.id} className="align-top">
          <Table.Cell className="max-w-56 py-3 align-top">
            <strong className="block break-words">{review.product.title}</strong>
            <Text size="xsmall" className="break-all">{review.product.handle}</Text>
            <div className="mt-2">{review.author}</div>
            <div className="mt-1">
              {review.verified_purchase
                ? <Badge size="2xsmall" color="green" className="whitespace-nowrap" title="Есть заявка с этим товаром">Покупал товар</Badge>
                : <Badge size="2xsmall" color="grey" className="whitespace-nowrap">Без заявки</Badge>}
            </div>
            <Text size="xsmall" className="mt-1">{review.created_at ? new Date(review.created_at).toLocaleString('ru-RU') : ''}</Text>
          </Table.Cell>
          <Table.Cell className="max-w-md py-3 align-top">
            <div className="text-ui-tag-orange-icon text-base tracking-wider" aria-label={`Оценка ${review.rating} из 5`}>{stars(review.rating)}</div>
            <p className="mt-1 whitespace-pre-line break-words text-sm">{review.text}</p>
            {editCount(review) > 0 ? <Text size="xsmall" className="mt-2">Правок автора: {editCount(review)} · версия {review.version}</Text> : null}
          </Table.Cell>
          <Table.Cell className="min-w-64 py-3 align-top">
            <Badge color={badgeColor[review.status as Status]}>{statusLabel[review.status as Status]}</Badge>
            {review.status === 'rejected' && review.moderation_note ? <Text size="xsmall" className="mt-1">Причина: {review.moderation_note}</Text> : null}
            <div className="mt-3 flex flex-col gap-2">
              {review.status !== 'approved' ? <Button size="small" disabled={Boolean(busy)} isLoading={busy === review.id} onClick={() => void decide(review, 'approved')}>Опубликовать</Button> : null}
              {review.status !== 'rejected' ? <>
                <Input size="small" placeholder="Причина отклонения" maxLength={300} value={reasons[review.id] ?? ''} onChange={(e) => setReasons((prev) => ({ ...prev, [review.id]: e.target.value }))} />
                <div className="flex flex-wrap gap-1">
                  {quickReasons.map((reason) => <button key={reason} type="button" className="rounded border border-ui-border-base px-1.5 py-0.5 text-xs text-ui-fg-subtle hover:bg-ui-bg-base-hover" onClick={() => setReasons((prev) => ({ ...prev, [review.id]: reason }))}>{reason}</button>)}
                </div>
                <Button size="small" variant="danger" disabled={Boolean(busy)} onClick={() => void decide(review, 'rejected')}>Отклонить</Button>
              </> : null}
            </div>
          </Table.Cell>
        </Table.Row>)}
      </Table.Body>
    </Table>
    {!reviews.length && !loading ? <Text className="py-8">{status === 'pending' ? 'Очередь пуста — все отзывы проверены.' : 'Здесь пока пусто.'}</Text> : null}
    <div className="mt-5 flex items-center justify-end gap-3">
      <Text size="small">Всего: {count}</Text>
      <Button variant="secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
      <Button variant="secondary" disabled={offset + 50 >= count} onClick={() => setOffset(offset + 50)}>Далее</Button>
    </div>
  </Container>;
}
export const config = defineRouteConfig({ label: 'Отзывы', icon: ChatBubbleLeftRight });
