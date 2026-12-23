'use client';
// Edit display fields only. Email is read-only because changing it requires verified SMTP, which is not configured.
import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

export type ProfileValues = { email: string; name: string; company: string; phone: string; whatsapp: string };

/** Submit one profile change with an inline success or error state. */
export function AccountProfileForm({ initial }: { initial: ProfileValues }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  /** Send only the editable fields; the server ignores anything else. */
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError('');
    setSaved(false);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.get('name'), company: form.get('company'), phone: form.get('phone'), whatsapp: form.get('whatsapp') }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Не удалось сохранить изменения');
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return <form onSubmit={submit} className="surface">
    <FieldGroup>
      <Field><FieldLabel htmlFor="profile-email">Email (логин)</FieldLabel><Input id="profile-email" value={initial.email} readOnly disabled aria-describedby="profile-email-note" /><FieldDescription>Смена email требует подтверждения по почте и пока недоступна — обратитесь к менеджеру.</FieldDescription></Field>
      <div className="vehicle-fields">
        <Field><FieldLabel htmlFor="profile-name">Имя и фамилия</FieldLabel><Input id="profile-name" name="name" defaultValue={initial.name} required minLength={2} maxLength={120} autoComplete="name" disabled={sending} /></Field>
        <Field><FieldLabel htmlFor="profile-company">Название компании</FieldLabel><Input id="profile-company" name="company" defaultValue={initial.company} maxLength={160} autoComplete="organization" disabled={sending} /></Field>
      </div>
      <div className="vehicle-fields">
        <Field><FieldLabel htmlFor="profile-phone">Телефон</FieldLabel><Input id="profile-phone" name="phone" type="tel" defaultValue={initial.phone} minLength={10} maxLength={25} autoComplete="tel" disabled={sending} /></Field>
        <Field><FieldLabel htmlFor="profile-whatsapp">WhatsApp</FieldLabel><Input id="profile-whatsapp" name="whatsapp" type="tel" defaultValue={initial.whatsapp} minLength={10} maxLength={25} disabled={sending} /></Field>
      </div>
      {error ? <Alert variant="destructive"><AlertTitle>Изменения не сохранены</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      {saved ? <Alert><AlertTitle><CheckCircle2 size={15} aria-hidden="true" /> Сохранено</AlertTitle><AlertDescription>Данные профиля обновлены.</AlertDescription></Alert> : null}
      <Button type="submit" disabled={sending}>{sending ? 'Сохраняем…' : 'Сохранить изменения'}</Button>
    </FieldGroup>
  </form>;
}
