'use client';
// The customer's own reviews with moderation status, rejection reason, edit link and delete.
import Link from 'next/link';
import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { RatingStars, REVIEW_STATUS } from '@/components/reviews';
import type { OwnReview } from '@/lib/types';

/** Render the list; deletion is optimistic only after the server confirms it. */
export function AccountReviews({ initial }: { initial: OwnReview[] }) {
  const [reviews, setReviews] = useState(initial);
  const [busy, setBusy] = useState('');

  async function remove(review: OwnReview) {
    if (busy || !window.confirm(`Удалить отзыв о «${review.product.title}»?`)) return;
    setBusy(review.id);
    try {
      const response = await fetch(`/api/reviews/${review.id}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) throw new Error();
      setReviews((list) => list.filter((entry) => entry.id !== review.id));
      toast.success('Отзыв удалён');
    } catch {
      toast.error('Не удалось удалить отзыв');
    } finally {
      setBusy('');
    }
  }

  if (!reviews.length) {
    return <Empty><EmptyHeader><EmptyTitle>Отзывов пока нет</EmptyTitle><EmptyDescription>Откройте товар в каталоге и оцените его в разделе «Отзывы покупателей».</EmptyDescription></EmptyHeader><Button asChild><Link href="/">Перейти в каталог</Link></Button></Empty>;
  }

  return <ul className="account-review-list">
    {reviews.map((review) => <li key={review.id} className="surface account-review">
      <div className="account-review-head">
        <Link href={`/products/${review.product.handle}`} className="account-review-product">{review.product.title}</Link>
        <Badge variant={REVIEW_STATUS[review.status].variant}>{REVIEW_STATUS[review.status].label}</Badge>
      </div>
      <div className="account-review-meta">
        <RatingStars value={review.rating} />
        <span>{review.updated_at ? new Date(review.updated_at).toLocaleDateString('ru-KZ') : ''}</span>
      </div>
      <p className="review-text">{review.text}</p>
      {review.status === 'rejected' && review.moderation_note ? <p className="reviews-own-note">Причина отклонения: {review.moderation_note}. Исправьте отзыв — он снова уйдёт на проверку.</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline"><Link href={`/products/${review.product.handle}#reviews`}><Pencil data-icon="inline-start" />Изменить</Link></Button>
        <Button size="sm" variant="ghost" onClick={() => remove(review)} disabled={busy === review.id}><Trash2 data-icon="inline-start" />Удалить</Button>
      </div>
    </li>)}
  </ul>;
}
