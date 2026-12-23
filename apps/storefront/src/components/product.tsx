'use client';
// Clean utilitarian automotive product card with monospace SKU/brand header, flat borders and inline cart stepper.
import Link from 'next/link';
import { Check, Minus, Package, Plus, ShoppingCart } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import type { Product } from '@/lib/types';
import { formatProductLabel } from '@/lib/format-product';
import { effectivePrice, formatTenge } from '@/lib/pricing';
import { useStore } from './store-provider';

/** Render generated demo art, an imported product image, or an explicit image-unavailable fallback. */
export function ProductImage({ product }: { product: Product }) {
  if (product.demo && product.image_index !== null) {
    const index = Number(product.image_index);
    return <div className="part-frame"><div role="img" aria-label={`${product.title} — иллюстрация`} className="part-image" style={{ backgroundPosition: `${(index % 3) * 50}% ${index >= 3 ? 100 : 0}%` }} /></div>;
  }
  if (product.thumbnail) return <img src={product.thumbnail} alt={product.title} className="aspect-square w-full object-contain" loading="lazy" />;
  return <div className="part-fallback" role="img" aria-label="Фото отсутствует"><Package size={44} /></div>;
}

/** Inline cart control: shows "В корзину", or an inline quantity stepper once already in the basket. */
export function AddToCart({ product, showOpenCart = false }: { product: Product; showOpenCart?: boolean }) {
  const { cart, busy, mutate, setOpen } = useStore();
  const existing = cart?.items?.find((item) => item.variant_id === product.variant_id);

  if (existing) {
    return <div className="in-cart-control">
      <div className="stepper" role="group" aria-label={`Количество ${product.title}`}>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={busy}
          aria-label="Уменьшить количество"
          onClick={() => existing.quantity <= 1 ? mutate({ action: 'remove', line_id: existing.id }) : mutate({ action: 'update', line_id: existing.id, quantity: existing.quantity - 1 })}
        ><Minus size={14} /></Button>
        <span className="stepper-qty" aria-live="polite">{existing.quantity} шт.</span>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={busy || existing.quantity >= 99}
          aria-label="Увеличить количество"
          onClick={() => mutate({ action: 'update', line_id: existing.id, quantity: existing.quantity + 1 })}
        ><Plus size={14} /></Button>
      </div>
      {showOpenCart ? <Button variant="default" className="w-full" onClick={() => setOpen(true)}><Check size={15} data-icon="inline-start" />В корзине — открыть</Button> : <button type="button" className="in-cart-link" onClick={() => setOpen(true)}>Открыть корзину</button>}
    </div>;
  }

  return <Button
    variant="catalog"
    className="w-full"
    disabled={busy || !product.variant_id}
    onClick={async () => {
      if (await mutate({ action: 'add', variant_id: product.variant_id, quantity: 1 })) toast.success('Товар добавлен в корзину');
    }}
  ><ShoppingCart size={15} data-icon="inline-start" />В корзину</Button>;
}

/** Present one flat, dense automotive catalog card with monospace SKU line and pipe-formatted name. */
export function ProductCard({ product, discountPercent = 0 }: { product: Product; discountPercent?: number }) {
  const label = formatProductLabel({ title: product.title, article: product.article, model: product.model, brand: product.brand });
  const discounted = effectivePrice(product.price, discountPercent);
  const showDiscount = discountPercent > 0 && product.price !== null && discounted !== null && discounted !== product.price;
  return <article className="product-card">
    <Link href={`/products/${product.handle}`} aria-label={label} className="product-card-media"><ProductImage product={product} /></Link>
    <div className="product-sku-row">
      {product.brand ? <span className="product-sku-brand">{product.brand}</span> : null}
      {product.article ? <code className="product-sku-code">{product.article}</code> : null}
      {showDiscount ? <Badge className="ml-auto text-[11px]">−{discountPercent}%</Badge> : null}
      {product.match_kind === 'fuzzy' || product.match_kind === 'related' ? <Badge variant="secondary" className={showDiscount ? 'text-[11px]' : 'ml-auto text-[11px]'}>Похожий</Badge> : null}
    </div>
    <Link className="product-title" href={`/products/${product.handle}`}>{label}</Link>
    <div className="kaspi-price-row">
      <div>
        <span className="kaspi-price-caption">Цена</span>
        {showDiscount ? <p className="product-price"><s className="price-was">{formatTenge(product.price)}</s> {formatTenge(discounted)}</p> : <p className="product-price">{product.price === null ? 'По запросу' : formatTenge(product.price)}</p>}
      </div>
      <div className="kaspi-availability">
        <span className="kaspi-price-caption">Наличие</span>
        <p className="product-meta">Уточняется</p>
      </div>
    </div>
    <div className="product-card-cta"><AddToCart product={product} /></div>
  </article>;
}
