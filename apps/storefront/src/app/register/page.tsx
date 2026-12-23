// Public registration entry point; the account itself is created server-side in Keycloak.
import Link from 'next/link';
import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
import { RegisterForm } from '@/components/register-form';
export const metadata = { title: 'Регистрация клиента', robots: { index: false, follow: false } };

/** Present the account benefits and the registration form in one restrained card. */
export default function RegisterPage() {
  return <Suspense><SiteShell><div className="container auth-page">
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><span>Регистрация</span></div>
    <div className="page-heading"><div><h1>Аккаунт клиента AUTERRA</h1><p className="page-subtitle">Единый вход, персональная скидка и история заявок. Данные компании проверяет менеджер.</p></div></div>
    <RegisterForm />
  </div></SiteShell></Suspense>;
}
