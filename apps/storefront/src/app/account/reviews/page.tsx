// The signed-in customer's reviews in every moderation state.
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { commerce } from '@/lib/commerce';
import { AccountReviews } from '@/components/account-reviews';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import type { OwnReview } from '@/lib/types';

export const metadata = { title: 'Мои отзывы' };

/** Load the bounded own-review list; moderation status and reasons come from the server projection. */
export default async function AccountReviewsPage() {
  const session = await readVerifiedSession();
  if (!session) redirect('/api/auth/login?returnTo=/account/reviews');
  let reviews: OwnReview[] = [];
  let failed = false;
  try {
    reviews = (await commerce('/auterra/account/reviews', { headers: accountHeaders(session) })).reviews || [];
  } catch { failed = true; }

  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const review of reviews) counts[review.status] += 1;

  return <>
    <div className="breadcrumbs"><Link href="/account">Кабинет</Link><span>/</span><span>Мои отзывы</span></div>
    <div className="page-heading">
      <div><h1>Мои отзывы</h1><p className="page-subtitle">Отзыв публикуется после проверки менеджером. Опубликовано: {counts.approved} · на модерации: {counts.pending} · отклонено: {counts.rejected}.</p></div>
    </div>
    {failed ? <Alert variant="destructive"><AlertTitle>Отзывы недоступны</AlertTitle><AlertDescription>Не удалось загрузить отзывы. Обновите страницу позже.</AlertDescription></Alert> : <AccountReviews initial={reviews} />}
  </>;
}
