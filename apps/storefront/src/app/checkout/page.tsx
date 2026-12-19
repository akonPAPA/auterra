// The first release submits requests only; this route never starts a bank payment or stock reserve.
import { Suspense } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/site-shell';
import { RequestForm } from '@/components/request-form';
export const metadata = { title: 'Оформить заявку', robots: { index: false, follow: false } };

/** Present the current cart summary and contact confirmation flow in a clean two-column checkout layout. */
export default function CheckoutPage() {
  return <Suspense><SiteShell><div className="container checkout-page">
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><span>Оформление заявки</span></div>
    <div className="page-heading"><div><h1>Оформление заявки</h1><p className="page-subtitle">Проверьте состав деталей и контакты — перед отправкой откроется окно подтверждения</p></div></div>
    <RequestForm />
  </div></SiteShell></Suspense>;
}
