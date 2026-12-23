'use client';
// Submit one durable request after explicit user confirmation; preserve the retry key until success is acknowledged.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Package, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldGroup, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatProductLabel } from '@/lib/format-product';
import type { CartItem } from '@/lib/types';
import { useStore } from './store-provider';

type DraftSubmission = {
  name: string;
  phone: string;
  city: string;
  delivery: 'pickup' | 'delivery';
  comment: string;
};

/** Small product thumbnail inside the checkout summary column. */
function LineThumb({ item }: { item: CartItem }) {
  if (item.demo && item.image_index !== undefined && item.image_index !== null) {
    const index = Number(item.image_index);
    return <div className="cart-thumb"><div className="part-image" style={{ backgroundPosition: `${(index % 3) * 50}% ${index >= 3 ? 100 : 0}%` }} /></div>;
  }
  if (item.thumbnail) return <div className="cart-thumb"><img src={item.thumbnail} alt="" loading="lazy" /></div>;
  return <div className="cart-thumb cart-thumb-fallback" aria-hidden="true"><Package size={20} /></div>;
}

/** Validate contact details, open an explicit purchase-request confirmation dialog, then submit idempotently. */
export function RequestForm() {
  const { cart, loading, busy, city: preferredCity, mutate, refresh, rememberRequest } = useStore();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const [cityInput, setCityInput] = useState(preferredCity);
  const [pendingConfirm, setPendingConfirm] = useState<DraftSubmission | null>(null);
  const router = useRouter();

  useEffect(() => { setCityInput((prev) => prev || preferredCity); }, [preferredCity]);

  /** Step 1: validate browser fields and show the confirmation dialog before sending to the backend. */
  function reviewBeforeSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cart || sending) return;
    setError('');
    const form = new FormData(event.currentTarget);
    setPendingConfirm({
      name: String(form.get('name') || '').trim(),
      phone: String(form.get('phone') || '').trim(),
      city: String(form.get('city') || '').trim(),
      delivery: form.get('delivery') === 'delivery' ? 'delivery' : 'pickup',
      comment: String(form.get('comment') || '').trim(),
    });
  }

  /** Step 2: persist an idempotent retry key per cart and navigate only after Medusa confirms durable creation. */
  async function confirmAndSend() {
    if (!cart || !pendingConfirm || sending) return;
    setError('');
    setSending(true);
    const storageKey = `auterra-request:${cart.id}`;
    const key = sessionStorage.getItem(storageKey) || crypto.randomUUID();
    sessionStorage.setItem(storageKey, key);
    try {
      const result = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: key,
          quote_version: cart.quote_version,
          customer: { ...pendingConfirm, consent },
        }),
      });
      const data = await result.json();
      if (!result.ok) {
        setPendingConfirm(null);
        if (result.status === 409) sessionStorage.removeItem(storageKey);
        if (data.message === 'PRICE_CHANGED') {
          await refresh();
          throw new Error('Цена или состав корзины изменились. Проверьте заявку и подтвердите её повторно.');
        }
        throw new Error(result.status === 400 ? 'Проверьте имя, телефон, город и согласие на обработку данных.' : data.message);
      }
      const firstLabel = cart.items[0] ? formatProductLabel({ title: cart.items[0].title, article: cart.items[0].article, model: cart.items[0].model, brand: cart.items[0].brand }) : 'Заявка из корзины';
      const summary = cart.items.length > 1 ? `${firstLabel} и ещё ${cart.items.length - 1}` : firstLabel;
      rememberRequest({ id: data.request.id, created_at: new Date().toISOString(), type: 'cart', summary });
      // Clear only after receiving the saved request ID; a lost response can still be retried with the same key.
      await mutate({ action: 'clear' });
      sessionStorage.removeItem(storageKey);
      router.push(`/requests/${data.request.id}`);
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  }

  if (loading) return <div className="surface"><Skeleton className="h-48 w-full" /></div>;
  if (!cart?.items.length) return <div className="surface"><h2 className="text-xl font-semibold">Корзина пуста</h2><p className="my-5 text-muted-foreground">Выберите детали перед отправкой заявки.</p><Button asChild><Link href="/">Перейти в каталог</Link></Button></div>;

  const totalCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const knownSubtotal = cart.items.reduce((sum, item) => sum + ((item.effective_unit_price ?? item.unit_price) ?? 0) * item.quantity, 0);
  const hasUnknownPrice = cart.items.some((item) => item.unit_price === null);
  const discount = cart.discount ?? null;

  return <>
    <div className="checkout-grid">
      <form onSubmit={reviewBeforeSubmit} className="surface checkout-form-card">
        <h2 className="text-xl font-semibold mb-5">Контактные данные и получение</h2>
        {error ? <Alert variant="destructive" className="mb-6"><AlertTitle>Не удалось отправить заявку</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
        <FieldGroup>
          <div className="vehicle-fields">
            <Field><FieldLabel htmlFor="name">Ваше имя</FieldLabel><Input id="name" name="name" required minLength={2} maxLength={100} autoComplete="name" disabled={sending} /></Field>
            <Field><FieldLabel htmlFor="phone">Телефон</FieldLabel><Input id="phone" name="phone" type="tel" required minLength={10} maxLength={25} placeholder="+7 700 000 00 00" autoComplete="tel" disabled={sending} /><FieldDescription>Для подтверждения цены и статуса.</FieldDescription></Field>
          </div>
          <div className="vehicle-fields">
            <Field><FieldLabel htmlFor="city">Город</FieldLabel><Input id="city" name="city" value={cityInput} onChange={(e) => setCityInput(e.target.value)} required minLength={2} maxLength={100} autoComplete="address-level2" disabled={sending} /></Field>
            <Field><FieldLabel htmlFor="delivery">Способ получения</FieldLabel><select id="delivery" name="delivery" className="native-select h-10" disabled={sending}><option value="pickup">Самовывоз — согласовать с менеджером</option><option value="delivery">Доставка — согласовать с менеджером</option></select></Field>
          </div>
          <Field><FieldLabel htmlFor="comment">Комментарий к заявке</FieldLabel><Textarea id="comment" name="comment" maxLength={1000} placeholder="Укажите VIN автомобиля, пожелания или вопрос по детали" disabled={sending} /></Field>
          <Field orientation="horizontal"><Checkbox id="consent" checked={consent} onCheckedChange={v => setConsent(v === true)} disabled={sending} /><FieldLabel htmlFor="consent">Согласен на обработку данных для этой заявки. <Link href="/privacy" className="text-primary underline">Подробнее</Link></FieldLabel></Field>
          <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={!consent || sending || busy}><ShieldCheck size={17} data-icon="inline-start" />Проверить и подтвердить заявку</Button>
        </FieldGroup>
      </form>

      <aside className="surface checkout-summary-card" aria-label="Состав заявки">
        <div className="checkout-summary-head">
          <h2>Ваш заказ</h2>
          <span className="facet-count">{totalCount} шт.</span>
        </div>
        <ul className="checkout-summary-list">{cart.items.map(item => {
          const label = formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand });
          return <li key={item.id} className="checkout-summary-line">
            <LineThumb item={item} />
            <div className="checkout-summary-copy">
              <span className="checkout-summary-title">{label}</span>
              <span className="checkout-summary-meta">{item.quantity} шт. · {(() => { const unit = item.effective_unit_price ?? item.unit_price; return unit === null ? 'Цена по запросу' : `${(unit * item.quantity).toLocaleString('ru-KZ')} ₸`; })()}</span>
            </div>
          </li>;
        })}</ul>
        <div className="cart-total-box">
          <div className="cart-total-row">
            <span>Предварительно</span>
            <strong>{knownSubtotal > 0 ? `${knownSubtotal.toLocaleString('ru-KZ')} ₸${hasUnknownPrice ? ' + по запросу' : ''}` : 'Уточнит менеджер'}</strong>
          </div>
          {discount ? <div className="cart-total-row cart-total-discount">
            <span>Скидка клиента −{discount.percent}%</span>
            <strong>−{(discount.base_total - discount.total).toLocaleString('ru-KZ')} ₸</strong>
          </div> : null}
          <p className="cart-summary">Оплата и резервирование на этом этапе не выполняются. Менеджер подтвердит цену, наличие и получение.</p>
        </div>
      </aside>
    </div>

    <Dialog open={pendingConfirm !== null} onOpenChange={(open) => { if (!open && !sending) setPendingConfirm(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Подтверждение заявки</DialogTitle>
          <DialogDescription>Проверьте состав деталей и контакты перед отправкой менеджеру.</DialogDescription>
        </DialogHeader>
        {pendingConfirm ? <div className="confirm-summary">
          <ul className="checkout-items">{cart.items.map(item => <li key={item.id}>
            <span>{formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand })} × {item.quantity}</span>
            <strong>{(() => { const unit = item.effective_unit_price ?? item.unit_price; return unit === null ? 'По запросу' : `${(unit * item.quantity).toLocaleString('ru-KZ')} ₸`; })()}</strong>
          </li>)}</ul>
          <dl className="detail-specs confirm-contacts">
            <dt>Получатель</dt><dd>{pendingConfirm.name}</dd>
            <dt>Телефон</dt><dd>{pendingConfirm.phone}</dd>
            <dt>Город</dt><dd>{pendingConfirm.city}</dd>
            <dt>Получение</dt><dd>{pendingConfirm.delivery === 'delivery' ? 'Доставка' : 'Самовывоз'}</dd>
            {pendingConfirm.comment ? <><dt>Комментарий</dt><dd>{pendingConfirm.comment}</dd></> : null}
          </dl>
          <p className="catalog-note">Оплата не списывается автоматически. После отправки откроется страница подтверждения статуса.</p>
        </div> : null}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" disabled={sending} onClick={() => setPendingConfirm(null)}>Изменить данные</Button>
          <Button type="button" disabled={sending} onClick={confirmAndSend}>
            <CheckCircle2 size={16} data-icon="inline-start" />
            {sending ? 'Отправляем…' : 'Подтверждаю и отправляю'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
