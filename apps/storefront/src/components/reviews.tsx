'use client';
// Product reviews: rating summary, moderated list, and the signed-in customer's own review form.
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Star, BadgeCheck, Pencil, Trash2, LoaderCircle, MessageSquareText } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { plural } from '@/lib/plural';
import type { OwnReview, ProductReviews, PublicReview, ReviewStatus } from '@/lib/types';

const RATING_WORDS = ['', 'Плохо', 'Так себе', 'Нормально', 'Хорошо', 'Отлично'];

export const REVIEW_STATUS: Record<ReviewStatus, { label: string; variant: 'default' | 'secondary' | 'destructive' }> = {
  pending: { label: 'На модерации', variant: 'secondary' },
  approved: { label: 'Опубликован', variant: 'default' },
  rejected: { label: 'Отклонён', variant: 'destructive' },
};

/** Map service error codes to short customer-facing text. */
function reviewError(code: string) {
  switch (code) {
    case 'AUTH_REQUIRED': return 'Сессия истекла. Войдите снова, чтобы оставить отзыв.';
    case 'ACCOUNT_BLOCKED': return 'Аккаунт заблокирован. Свяжитесь с менеджером.';
    case 'REVIEW_RATE_LIMITED': return 'Слишком много отзывов за сутки. Попробуйте завтра.';
    case 'INVALID_REVIEW': return 'Проверьте оценку и текст: от 10 до 2000 символов, без ссылок.';
    case 'PRODUCT_NOT_FOUND': return 'Товар снят с публикации.';
    case 'REVIEW_CONFLICT': return 'Отзыв уже изменён в другой вкладке. Обновите страницу.';
    default: return code || 'Не удалось сохранить отзыв. Попробуйте ещё раз.';
  }
}

/** Read-only star row; partial averages round to the nearest half visually via width clipping. */
export function RatingStars({ value, size = 14, label }: { value: number; size?: number; label?: string }) {
  const clamped = Math.max(0, Math.min(5, value));
  return <span className="rating-stars" role="img" aria-label={label ?? `Оценка ${clamped.toLocaleString('ru-RU')} из 5`}>
    <span className="rating-stars-base" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} />)}</span>
    <span className="rating-stars-fill" aria-hidden="true" style={{ width: `${(clamped / 5) * 100}%` }}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} fill="currentColor" />)}</span>
  </span>;
}

/** One-line rating summary under the product title that jumps to the reviews section. */
export function RatingSummaryLink({ average, count }: { average: number | null; count: number }) {
  if (!count || average === null) return <a href="#reviews" className="rating-summary-link muted">Отзывов пока нет · оставить первый</a>;
  return <a href="#reviews" className="rating-summary-link">
    <RatingStars value={average} />
    <strong>{average.toLocaleString('ru-RU')}</strong>
    <span>{count} {plural(count, 'отзыв', 'отзыва', 'отзывов')}</span>
  </a>;
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString('ru-KZ', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

/** Accessible 1..5 picker built on radio inputs so keyboard arrows work natively. */
function StarPicker({ value, onChange, disabled }: { value: number; onChange: (value: number) => void; disabled?: boolean }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return <fieldset className="star-picker" disabled={disabled} onMouseLeave={() => setHover(0)}>
    <legend className="sr-only">Оценка</legend>
    {[1, 2, 3, 4, 5].map((n) => <label key={n} className={`star-picker-option${n <= shown ? ' on' : ''}`} onMouseEnter={() => setHover(n)}>
      <input type="radio" name="rating" value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
      <Star size={26} fill={n <= shown ? 'currentColor' : 'none'} aria-hidden="true" />
      <span className="sr-only">{n} — {RATING_WORDS[n]}</span>
    </label>)}
    <span className="star-picker-word" aria-hidden="true">{shown ? RATING_WORDS[shown] : 'Выберите оценку'}</span>
  </fieldset>;
}

function ReviewItem({ review }: { review: PublicReview }) {
  return <li className="review-item">
    <div className="review-item-head">
      <span className="review-author">{review.author}</span>
      {review.verified_purchase ? <span className="review-verified"><BadgeCheck size={14} aria-hidden="true" />Заказывал через AUTERRA</span> : null}
      <span className="review-date">{formatDate(review.created_at)}</span>
    </div>
    <RatingStars value={review.rating} />
    <p className="review-text">{review.text}</p>
  </li>;
}

/** Form for creating or editing the caller's review. */
function ReviewForm({ product, initial, onSaved, onCancel }: { product: string; initial: OwnReview | null; onSaved: (review: OwnReview) => void; onCancel?: () => void }) {
  const [rating, setRating] = useState(initial?.rating ?? 0);
  const [text, setText] = useState(initial?.text ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const length = text.trim().length;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!rating) { setError('Поставьте оценку от 1 до 5.'); return; }
    if (length < 10) { setError('Напишите хотя бы 10 символов: что понравилось, как подошла деталь.'); return; }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product, rating, text }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(reviewError(data.message));
      toast.success(initial ? 'Отзыв обновлён и отправлен на модерацию' : 'Спасибо! Отзыв появится после проверки менеджером');
      onSaved(data.review);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return <form className="review-form" onSubmit={submit}>
    <StarPicker value={rating} onChange={setRating} disabled={saving} />
    <label htmlFor="review-text" className="text-sm font-semibold">Ваш отзыв</label>
    <Textarea id="review-text" value={text} onChange={(event) => setText(event.target.value.slice(0, 2000))} rows={4} maxLength={2000} disabled={saving}
      placeholder="Как подошла деталь, качество, упаковка, срок службы. Ссылки не публикуются." aria-describedby="review-text-hint" />
    <div className="review-form-foot">
      <span id="review-text-hint" className={`review-counter${length > 0 && length < 10 ? ' warn' : ''}`}>{length} / 2000</span>
      <div className="review-form-actions">
        {onCancel ? <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>Отмена</Button> : null}
        <Button type="submit" disabled={saving}>{saving ? <LoaderCircle className="search-spinner" data-icon="inline-start" /> : null}{initial ? 'Сохранить изменения' : 'Отправить отзыв'}</Button>
      </div>
    </div>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    <p className="catalog-note">Отзывы публикуются после проверки менеджером. Изменённый отзыв проходит модерацию заново.</p>
  </form>;
}

/** Full reviews section for the product page. */
export function ProductReviewsSection({ product, initial, signedIn }: { product: string; initial: ProductReviews | null; signedIn: boolean }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [own, setOwn] = useState<OwnReview | null>(initial?.own ?? null);
  const [editing, setEditing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!data) {
    return <section id="reviews" className="surface reviews-section" aria-labelledby="reviews-title">
      <h2 id="reviews-title">Отзывы</h2>
      <Alert variant="destructive"><AlertTitle>Отзывы временно недоступны</AlertTitle><AlertDescription>Обновите страницу позже.</AlertDescription></Alert>
    </section>;
  }

  const { summary } = data;
  const max = Math.max(1, ...summary.distribution.map((row) => row.count));

  async function loadMore() {
    if (!data || loadingMore) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`/api/reviews?${new URLSearchParams({ product, offset: String(data.reviews.length) })}`);
      if (!response.ok) throw new Error();
      const next = (await response.json()) as ProductReviews;
      setData({ ...data, reviews: [...data.reviews, ...next.reviews.filter((review) => !data.reviews.some((seen) => seen.id === review.id))], count: next.count });
    } catch {
      toast.error('Не удалось загрузить отзывы');
    } finally {
      setLoadingMore(false);
    }
  }

  async function remove() {
    if (!own || deleting) return;
    if (!window.confirm('Удалить ваш отзыв? Это действие нельзя отменить.')) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/reviews/${own.id}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) throw new Error();
      setOwn(null);
      setEditing(false);
      toast.success('Отзыв удалён');
      router.refresh();
    } catch {
      toast.error('Не удалось удалить отзыв');
    } finally {
      setDeleting(false);
    }
  }

  const returnTo = `/products/${product}#reviews`;

  return <section id="reviews" className="surface reviews-section" aria-labelledby="reviews-title">
    <div className="reviews-head">
      <h2 id="reviews-title"><MessageSquareText size={18} aria-hidden="true" />Отзывы покупателей</h2>
      <span className="toolbar-count">{summary.count} {plural(summary.count, 'отзыв', 'отзыва', 'отзывов')}</span>
    </div>

    <div className="reviews-layout">
      <aside className="reviews-summary" aria-label="Сводка оценок">
        <div className="reviews-average">
          <strong>{summary.average !== null ? summary.average.toLocaleString('ru-RU') : '—'}</strong>
          <div>
            <RatingStars value={summary.average ?? 0} size={16} />
            <span>{summary.count ? `на основе ${summary.count} ${plural(summary.count, 'оценки', 'оценок', 'оценок')}` : 'Оценок пока нет'}</span>
          </div>
        </div>
        <ul className="reviews-distribution" aria-label="Распределение оценок">
          {summary.distribution.map((row) => <li key={row.stars} aria-label={`${row.stars} из 5: ${row.count} ${plural(row.count, 'оценка', 'оценки', 'оценок')}`}>
            <span aria-hidden="true">{row.stars}<Star size={11} fill="currentColor" /></span>
            <span className="reviews-bar" aria-hidden="true"><span style={{ width: `${(row.count / max) * 100}%` }} /></span>
            <span className="reviews-bar-count" aria-hidden="true">{row.count}</span>
          </li>)}
        </ul>

        <div className="reviews-own">
          {!signedIn ? <>
            <p className="text-sm">Оставлять отзывы могут зарегистрированные клиенты.</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm"><Link href={`/api/auth/login?${new URLSearchParams({ returnTo })}`}>Войти</Link></Button>
              <Button asChild size="sm" variant="outline"><Link href="/register">Регистрация</Link></Button>
            </div>
          </> : own && !editing ? <div className="reviews-own-card">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Ваш отзыв</span>
              <Badge variant={REVIEW_STATUS[own.status].variant}>{REVIEW_STATUS[own.status].label}</Badge>
            </div>
            <RatingStars value={own.rating} />
            <p className="review-text">{own.text}</p>
            {own.status === 'rejected' && own.moderation_note ? <p className="reviews-own-note">Причина: {own.moderation_note}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil data-icon="inline-start" />Изменить</Button>
              <Button size="sm" variant="ghost" onClick={remove} disabled={deleting}><Trash2 data-icon="inline-start" />Удалить</Button>
            </div>
          </div> : null}
        </div>
      </aside>

      <div className="reviews-main">
        {signedIn && (!own || editing) ? <ReviewForm product={product} initial={editing ? own : null} onSaved={(review) => { setOwn(review); setEditing(false); }} onCancel={editing ? () => setEditing(false) : undefined} /> : null}

        {data.reviews.length ? <ul className="review-list">{data.reviews.map((review) => <ReviewItem key={review.id} review={review} />)}</ul>
          : <p className="reviews-empty">Пока нет опубликованных отзывов. Расскажите, как подошла деталь, — это поможет другим покупателям.</p>}

        {data.reviews.length < data.count ? <Button variant="outline" onClick={loadMore} disabled={loadingMore} className="mt-3">
          {loadingMore ? <LoaderCircle className="search-spinner" data-icon="inline-start" /> : null}Показать ещё
        </Button> : null}
      </div>
    </div>
  </section>;
}
