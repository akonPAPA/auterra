// Product detail pages follow the Kaspi structured split-card + tabs layout with no false stock claims.
import { Suspense } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ScanLine } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { AddToCart } from '@/components/product';
import { CopyArticleButton, ProductGallery, ProductTabs } from '@/components/product-detail-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { commerce } from '@/lib/commerce';
import { formatProductLabel } from '@/lib/format-product';
import { productJsonLd, safeJsonLd } from '@/lib/seo';
import type { Product } from '@/lib/types';
export const dynamic = 'force-dynamic';

/** Load one product by its canonical handle from the public Medusa catalog. */
async function getProduct(handle: string): Promise<Product> {
  const { products } = await commerce('/auterra/catalog');
  const product = products.find((p: Product) => p.handle === handle);
  if (!product) notFound();
  return product;
}

/** Give each actual product an indexable pipe-formatted title, keywords and OpenGraph metadata. */
export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }) {
  const p = await getProduct((await params).handle);
  const label = formatProductLabel({ title: p.title, article: p.article, model: p.model, brand: p.brand });
  return {
    title: label,
    description: p.description || `${label} — автозапчасть ${p.brand || ''} в каталоге AUTERRA group. Проверка совместимости по VIN / FRAME.`,
    keywords: [p.title, p.article, p.brand, p.category_name, 'AUTERRA group', 'автозапчасти'].filter(Boolean),
    openGraph: {
      title: `${label} | AUTERRA group`,
      description: p.description,
      type: 'website',
      locale: 'ru_KZ',
    },
  };
}

/** Render structured PDP with JSON-LD Product schema, zoom gallery, divided price block and tabbed details. */
export default async function ProductPage({ params }: { params: Promise<{ handle: string }> }) {
  const p = await getProduct((await params).handle);
  const label = formatProductLabel({ title: p.title, article: p.article, model: p.model, brand: p.brand });

  return <Suspense><SiteShell><div className="container">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(productJsonLd(p, label)) }} />
    <div className="pdp-topbar">
      <div className="breadcrumbs">
        <Link href="/">Каталог</Link><span>/</span>
        <Link href={`/?category=${p.category}`}>{p.category_name}</Link><span>/</span>
        <span>{label}</span>
      </div>
      <CopyArticleButton article={p.article} />
    </div>

    <article className="surface product-detail kaspi-pdp">
      <ProductGallery product={p} label={label} />
      <div className="pdp-info">
        <div className="pdp-badges">
          {p.brand ? <Badge variant="outline">{p.brand}</Badge> : null}
          {p.demo ? <Badge variant="secondary">Демонстрационный товар</Badge> : null}
        </div>
        <h1>{label}</h1>
        <div className="pdp-price-strip">
          <div>
            <span className="kaspi-price-caption">Цена</span>
            <p className="product-price">{p.price === null ? 'Цена по запросу' : `${new Intl.NumberFormat('ru-KZ').format(p.price)} ₸`}</p>
          </div>
          <div>
            <span className="kaspi-price-caption">Наличие и резерв</span>
            <p className="pdp-stock-note">Уточняется менеджером</p>
          </div>
        </div>

        <div className="pdp-actions">
          <AddToCart product={p} showOpenCart />
          <Button asChild variant="outline" className="w-full">
            <Link href={`/vin?${new URLSearchParams({ part: label })}`}><ScanLine size={16} data-icon="inline-start" />Проверить совместимость по VIN</Link>
          </Button>
        </div>

        <dl className="detail-specs mt-6">
          <dt>Артикул</dt><dd>{p.article || '—'}</dd>
          <dt>Бренд</dt><dd>{p.brand || '—'}</dd>
          {p.model ? <><dt>Модель</dt><dd>{p.model}</dd></> : null}
          <dt>Категория</dt><dd>{p.category_name}</dd>
        </dl>
        <p className="catalog-note">Добавление в корзину не резервирует товар и не списывает оплату; подтверждение выполняется перед отправкой заявки.</p>
      </div>
    </article>

    <ProductTabs product={p} label={label} />
  </div></SiteShell></Suspense>;
}
