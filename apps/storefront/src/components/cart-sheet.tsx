'use client';
// The accessible cart drawer displays Medusa lines with thumbnails, unit/line prices and bounded quantity controls.
import Link from 'next/link';
import { Minus, Plus, Trash2, ShoppingBag, Package, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { formatProductLabel } from '@/lib/format-product';
import type { CartItem } from '@/lib/types';
import { useStore } from './store-provider';

/** Render a compact thumbnail for a cart line, matching the catalog illustration or imported photo. */
function CartThumb({ item }: { item: CartItem }) {
  if (item.demo && item.image_index !== undefined && item.image_index !== null) {
    const index = Number(item.image_index);
    return <div className="cart-thumb"><div className="part-image" style={{ backgroundPosition: `${(index % 3) * 50}% ${index >= 3 ? 100 : 0}%` }} /></div>;
  }
  if (item.thumbnail) return <div className="cart-thumb"><img src={item.thumbnail} alt="" loading="lazy" /></div>;
  return <div className="cart-thumb cart-thumb-fallback" aria-hidden="true"><Package size={24} /></div>;
}

/** Format a visible unit price for cart lines, preferring the discounted price when the server supplied one. */
function priceLabel(unitPrice: number | null, effective: number | null | undefined, quantity: number) {
  const base = unitPrice === null ? null : effective ?? unitPrice;
  if (base === null) return 'Цена по запросу';
  const line = new Intl.NumberFormat('ru-KZ').format(base * quantity);
  const unit = new Intl.NumberFormat('ru-KZ').format(base);
  return quantity > 1 ? `${line} ₸ · ${unit} ₸ / шт.` : `${unit} ₸`;
}

/** Render the current cart with bounded quantity controls, discounted subtotal and checkout link. */
export function CartSheet() {
  const { cart, open, setOpen, busy, mutate } = useStore();
  const items = cart?.items || [];
  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const knownSubtotal = items.reduce((sum, item) => sum + ((item.effective_unit_price ?? item.unit_price) ?? 0) * item.quantity, 0);
  const hasUnknownPrice = items.some((item) => item.unit_price === null);
  const discount = cart?.discount ?? null;

  return <Sheet open={open} onOpenChange={setOpen}><SheetContent className="overflow-y-auto sm:max-w-lg">
    <SheetHeader>
      <SheetTitle>Корзина {totalCount ? `(${totalCount})` : ''}</SheetTitle>
      <SheetDescription>Цена и наличие подтверждаются менеджером перед оплатой.</SheetDescription>
    </SheetHeader>
    <div className="px-5 pb-6">{items.length ? <>
      <div className="cart-lines">{items.map(item => {
        const label = formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand });
        return <div className="cart-line" key={item.id}>
          <div className="cart-line-row">
            <CartThumb item={item} />
            <div className="cart-line-body">
              {item.handle ? <Link href={`/products/${item.handle}`} onClick={() => setOpen(false)} className="cart-line-title">{label}</Link> : <h3>{label}</h3>}
              <p className="cart-line-price">{priceLabel(item.unit_price, item.effective_unit_price, item.quantity)}</p>
              <div className="quantity">
                <Button variant="outline" size="icon-sm" aria-label={`Уменьшить ${label}`} disabled={busy || item.quantity <= 1} onClick={() => mutate({ action: 'update', line_id: item.id, quantity: item.quantity - 1 })}><Minus /></Button>
                <span aria-live="polite">{item.quantity}</span>
                <Button variant="outline" size="icon-sm" aria-label={`Увеличить ${label}`} disabled={busy || item.quantity >= 99} onClick={() => mutate({ action: 'update', line_id: item.id, quantity: item.quantity + 1 })}><Plus /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Удалить ${label}`} disabled={busy} onClick={() => mutate({ action: 'remove', line_id: item.id })}><Trash2 /></Button>
              </div>
            </div>
          </div>
        </div>;
      })}</div>
      <div className="cart-total-box">
        <div className="cart-total-row">
          <span>Предварительно ({totalCount} шт.)</span>
          <strong>{knownSubtotal > 0 ? `${new Intl.NumberFormat('ru-KZ').format(knownSubtotal)} ₸${hasUnknownPrice ? ' + по запросу' : ''}` : 'Цена по запросу'}</strong>
        </div>
        {discount ? <div className="cart-total-row cart-total-discount">
          <span>Скидка клиента −{discount.percent}%</span>
          <strong>−{new Intl.NumberFormat('ru-KZ').format(Math.max(0, discount.base_total - discount.total))} ₸</strong>
        </div> : null}
        <p className="cart-summary">Отправьте заявку — откроется окно подтверждения. Менеджер уточнит стоимость, совместимость и получение.</p>
      </div>
      <Button asChild className="w-full" size="lg"><Link href="/checkout" onClick={() => setOpen(false)}>Перейти к подтверждению заявки<ArrowRight data-icon="inline-end" /></Link></Button>
    </> : <Empty><EmptyHeader><ShoppingBag className="mx-auto size-9 text-muted-foreground" /><EmptyTitle>В корзине пока пусто</EmptyTitle><EmptyDescription>Добавьте нужные детали из каталога или воспользуйтесь подбором по VIN.</EmptyDescription></EmptyHeader></Empty>}
    </div>
  </SheetContent></Sheet>;
}
