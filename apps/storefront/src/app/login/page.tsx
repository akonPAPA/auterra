// Explain the login entry point without exposing whether an email exists in the realm.
import Link from 'next/link';
import { Suspense } from 'react';
import { ShieldCheck, LogIn } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { readSession } from '@/lib/auth';
export const metadata = { title: 'Вход для клиентов', robots: { index: false, follow: false } };

const errors: Record<string, string> = {
  flow_expired: 'Сессия входа истекла. Начните вход заново.',
  state_mismatch: 'Проверка безопасности входа не пройдена. Начните вход заново.',
  cancelled: 'Вход отменён.',
  missing_code: 'Keycloak не вернул код авторизации. Попробуйте снова.',
  login_failed: 'Не удалось подтвердить вход. Проверьте логин и пароль.',
  account_mismatch: 'Вход выполнен под другим аккаунтом. Войдите с email, указанным при регистрации.',
  auth_unavailable: 'Сервис входа временно недоступен. Попробуйте позже.',
  auth_failed: 'Сервис входа временно недоступен. Попробуйте позже.',
  session_expired: 'Сессия истекла. Войдите снова.',
};

/** Present the single login entry point; the password itself is only ever typed on the Keycloak page. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const error = typeof params.error === 'string' ? errors[params.error] : '';
  const session = await readSession();
  const returnTo = typeof params.returnTo === 'string' ? params.returnTo : '/account';

  return <Suspense><SiteShell><div className="container auth-page">
    <div className="auth-card surface">
      <div className="auth-card-head">
        <ShieldCheck size={22} aria-hidden="true" />
        <h1>Вход для клиентов AUTERRA</h1>
      </div>
      <p className="page-subtitle">Единый вход через Keycloak. Пароль вводится только на защищённой странице провайдера и не передаётся магазину.</p>
      {error ? <Alert variant="destructive" className="mt-4"><AlertTitle>Вход не выполнен</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      {session ? <div className="auth-signed-in">
        <p>Вы уже вошли как <strong>{session.email || session.name || 'клиент'}</strong>.</p>
        <div className="auth-actions">
          <Button asChild><Link href="/account">Перейти в кабинет</Link></Button>
          <Button asChild variant="outline"><Link href={`/api/auth/logout?returnTo=${encodeURIComponent('/')}`}>Выйти</Link></Button>
        </div>
      </div> : <>
        <div className="auth-actions">
          <Button asChild size="lg"><Link href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}><LogIn size={17} data-icon="inline-start" />Войти</Link></Button>
          <Button asChild size="lg" variant="outline"><Link href="/register">Создать аккаунт</Link></Button>
        </div>
        <ul className="auth-benefits">
          <li>Персональная скидка, назначенная менеджером</li>
          <li>История заявок и статусы в одном месте</li>
          <li>Сохранённый автомобиль для подбора деталей</li>
        </ul>
      </>}
    </div>
  </div></SiteShell></Suspense>;
}
