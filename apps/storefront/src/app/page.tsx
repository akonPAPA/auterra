// Render the catalog immediately above the fold from Medusa's public projection with live facets and JSON-LD SEO.
import Link from 'next/link';
import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
import { ActiveFilterChips, CatalogFilters, CatalogSort, MobileFilters } from '@/components/catalog-filters';
import { ProductCard } from '@/components/product';
import { VinQuickBar } from '@/components/vin-quick-bar';
import { VehicleQuickPick } from '@/components/vehicle-quick-pick';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Button } from '@/components/ui/button';
import { commerce, customerDiscount } from '@/lib/commerce';
import { categories } from '@/lib/navigation';
import { catalogListJsonLd, safeJsonLd, siteJsonLd } from '@/lib/seo';
import type { SearchResult } from '@/lib/types';
export const dynamic = 'force-dynamic';

/** Build an indexable catalog page with URL-backed filters, facets and bounded pagination. */
export default async function CatalogPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  let result: SearchResult = { products: [], count: 0, offset: 0, limit: 12, brands: [], query: '', interpretation: null, suggested_query: null, approximate: false, demo: false }; let failed = false;
  const search = new URLSearchParams();
  for (const key of ['q', 'category', 'brand', 'price', 'sort', 'page']) {
    const value = params[key];
    if (value) for (const v of Array.isArray(value) ? value.slice(0, 20) : [value]) search.append(key, v);
  }
  try { result = await commerce(`/auterra/search?${search}`); } catch { failed = true; }
  const discount = await customerDiscount();
  const products = result.products;
  const brands = result.brands;
  const page = Math.floor(result.offset / result.limit) + 1;
  const totalPages = Math.max(1, Math.ceil(result.count / result.limit));
  const categoryKey = typeof params.category === 'string' ? params.category : '';
  const activeCategoryName = categories.find((c) => c.id === categoryKey)?.name;

  return <Suspense><SiteShell>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(siteJsonLd()) }} />
    {products.length ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(catalogListJsonLd(products)) }} /> : null}

    <div className="container">
      <div className="breadcrumbs">
        <Link href="/">Главная</Link><span>/</span><Link href="/">Каталог</Link>
        {activeCategoryName && categoryKey ? <><span>/</span><span>{activeCategoryName}</span></> : null}
      </div>

      <div className="page-heading">
        <div>
          <h1>{result.query ? `Поиск: «${result.query}»` : activeCategoryName && categoryKey ? activeCategoryName : 'Каталог автозапчастей'}</h1>
        </div>
        <div className="page-heading-badges">
          {discount > 0 ? <Badge>Ваша скидка −{discount}%</Badge> : null}
          {result.demo ? <Badge variant="secondary">Демо-каталог</Badge> : null}
        </div>
      </div>

      {!result.query ? <VinQuickBar /> : null}
      {!result.query && !categoryKey && page === 1 ? <VehicleQuickPick /> : null}

      {result.interpretation || result.approximate ? <Alert className="mb-4"><AlertTitle>{result.interpretation ? `Распознана раскладка: ${result.interpretation}` : result.suggested_query ? `Показаны результаты по запросу «${result.suggested_query}»` : 'Похожие варианты'}</AlertTitle><AlertDescription>Проверьте артикул и применяемость детали. {result.approximate ? 'Запрос обработан с учётом опечаток.' : 'Исходный запрос сохранён.'}</AlertDescription></Alert> : null}

      {failed ? <Alert variant="destructive" className="mb-12"><AlertTitle>Каталог временно недоступен</AlertTitle><AlertDescription>Не удалось получить товары. Обновите страницу через некоторое время.</AlertDescription></Alert> : <div className="catalog-layout">
        <CatalogFilters brands={brands} facets={result.facets} />
        <section aria-label="Товары" className="catalog-main">
          <div className="toolbar">
            <span className="toolbar-count">{result.query ? `Найдено: ${result.count}` : `Товаров: ${result.count}`}{totalPages > 1 ? ` · стр. ${page} из ${totalPages}` : ''}</span>
            <div className="toolbar-controls">
              <MobileFilters brands={brands} facets={result.facets} />
              <CatalogSort />
            </div>
          </div>
          <ActiveFilterChips facets={result.facets} />
          {products.length ? <div className="product-grid">{products.map(p => <ProductCard key={p.id} product={p} discountPercent={discount} />)}</div> : <Empty><EmptyHeader><EmptyTitle>Ничего не найдено</EmptyTitle><EmptyDescription>Попробуйте другой артикул, название узла или расшифровку по VIN.</EmptyDescription></EmptyHeader><div className="flex flex-wrap gap-3"><Button asChild variant="outline"><Link href="/">Сбросить фильтры</Link></Button><Button asChild><Link href="/vin">Поиск по VIN</Link></Button></div></Empty>}
          {result.count > result.limit ? <nav className="pagination" aria-label="Страницы">{Array.from(new Set([1, page - 1, page, page + 1, totalPages])).filter(p => p >= 1 && p <= totalPages).sort((a, b) => a - b).map(number => { const q = new URLSearchParams(search); q.set('page', String(number)); return <Button asChild key={number} variant={page === number ? 'default' : 'outline'} size="sm"><Link href={`/?${q}`} aria-current={page === number ? 'page' : undefined}>{number}</Link></Button>; })}</nav> : null}
          <p className="catalog-note">Цена, наличие и применяемость подтверждаются менеджером до оплаты.{products.some(p => p.demo) ? ' Изображения демонстрационных позиций — иллюстрации.' : ''}</p>
        </section>
      </div>}
    </div>
  </SiteShell></Suspense>;
}
