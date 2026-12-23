'use client';
// Register a customer account, then hand off to Keycloak for the first password entry.
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

/** Collect the business profile, validate it in the browser, then submit once with a clear error surface. */
export function RegisterForm() {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const router = useRouter();

  /** Send the registration and redirect to Keycloak with the email prefilled. */
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !consent) return;
    setError('');
    setSending(true);
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    if (password !== String(form.get('password_confirm') || '')) {
      setError('Пароли не совпадают.');
      setSending(false);
      return;
    }
    try {
      const response = await fetch('/api/account/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          name: form.get('name'),
          company: form.get('company'),
          phone: form.get('phone'),
          whatsapp: form.get('whatsapp'),
          password,
          consent,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Не удалось создать аккаунт');
      router.push(`/api/auth/login?intent=register&login_hint=${encodeURIComponent(data.login_hint || '')}&returnTo=${encodeURIComponent('/account')}`);
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  }

  return <form onSubmit={submit} className="surface auth-form">
    <FieldGroup>
      <div className="vehicle-fields">
        <Field><FieldLabel htmlFor="reg-name">Имя и фамилия</FieldLabel><Input id="reg-name" name="name" required minLength={2} maxLength={120} autoComplete="name" disabled={sending} /></Field>
        <Field><FieldLabel htmlFor="reg-company">Название компании</FieldLabel><Input id="reg-company" name="company" maxLength={160} autoComplete="organization" placeholder="ИП / ТОО, если есть" disabled={sending} /></Field>
      </div>
      <Field><FieldLabel htmlFor="reg-email">Email</FieldLabel><Input id="reg-email" name="email" type="email" required maxLength={200} autoComplete="email" disabled={sending} /><FieldDescription>Используется как логин. Изменить его самостоятельно нельзя.</FieldDescription></Field>
      <div className="vehicle-fields">
        <Field><FieldLabel htmlFor="reg-phone">Телефон</FieldLabel><Input id="reg-phone" name="phone" type="tel" required minLength={10} maxLength={25} autoComplete="tel" placeholder="+7 700 000 00 00" disabled={sending} /></Field>
        <Field><FieldLabel htmlFor="reg-whatsapp">WhatsApp</FieldLabel><Input id="reg-whatsapp" name="whatsapp" type="tel" required minLength={10} maxLength={25} placeholder="+7 700 000 00 00" disabled={sending} /><FieldDescription>Номер для согласования заявок и скидки.</FieldDescription></Field>
      </div>
      <div className="vehicle-fields">
        <Field><FieldLabel htmlFor="reg-password">Пароль</FieldLabel><Input id="reg-password" name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" disabled={sending} /><FieldDescription>Не менее 10 символов.</FieldDescription></Field>
        <Field><FieldLabel htmlFor="reg-password-confirm">Повторите пароль</FieldLabel><Input id="reg-password-confirm" name="password_confirm" type="password" required minLength={10} maxLength={128} autoComplete="new-password" disabled={sending} /></Field>
      </div>
      <Field orientation="horizontal"><Checkbox id="reg-consent" checked={consent} onCheckedChange={(value) => setConsent(value === true)} disabled={sending} /><FieldLabel htmlFor="reg-consent">Согласен на обработку данных аккаунта и заявок. <Link href="/privacy" className="text-primary underline">Подробнее</Link></FieldLabel></Field>
      {error ? <Alert variant="destructive"><AlertTitle>Не удалось создать аккаунт</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      <div className="auth-actions">
        <Button type="submit" size="lg" disabled={!consent || sending}>
          <UserPlus size={17} data-icon="inline-start" />
          {sending ? 'Создаём аккаунт…' : 'Создать аккаунт'}
        </Button>
        <Button asChild variant="outline" size="lg"><Link href="/login">У меня уже есть аккаунт<ArrowRight size={15} data-icon="inline-end" /></Link></Button>
      </div>
      <p className="catalog-note">После создания аккаунта откроется защищённая страница Keycloak, где нужно один раз ввести пароль. Скидку назначает менеджер после проверки компании.</p>
    </FieldGroup>
  </form>;
}
