// Private confirmation pages retrieve requests by both URL ID and the signed owner's session.
import { Suspense } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/site-shell';
import { RequestStatusPanel, type PublicRequestData } from '@/components/request-status';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { commerce, session } from '@/lib/commerce';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Статус заявки', robots: { index: false, follow: false } };

/** Show success only for a persisted, owner-accessible request, never for an optimistic browser state. */
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owner = await session();
  let request: PublicRequestData | null = null;
  let unavailable = false;
  try {
    if (owner) request = (await commerce(`/auterra/sales-requests/${encodeURIComponent(id)}`, {}, owner)).request;
  } catch (e) {
    unavailable = (e as { status?: number }).status !== 404;
  }

  return <Suspense><SiteShell><div className="container checkout-layout">
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><span>Статус заявки</span></div>
    <div className="surface">
      {request ? <RequestStatusPanel initial={request} /> : <>
        <Alert variant="destructive">
          <AlertTitle>{unavailable ? 'Сервис временно недоступен' : 'Заявка недоступна'}</AlertTitle>
          <AlertDescription>{unavailable ? 'Обновите страницу позже.' : 'Откройте ссылку в том браузере, где была отправлена заявка.'}</AlertDescription>
        </Alert>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button asChild><Link href="/">Вернуться в каталог</Link></Button>
          <Button asChild variant="outline"><Link href={`/requests/${encodeURIComponent(id)}`}>Повторить проверку</Link></Button>
        </div>
      </>}
    </div>
  </div></SiteShell></Suspense>;
}
