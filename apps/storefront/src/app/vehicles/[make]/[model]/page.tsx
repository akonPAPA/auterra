// Catalog filtered to one make and model, with an honest empty state instead of invented fitment.
import Link from 'next/link';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { ScanLine } from 'lucide-react';
import { SiteShell } from '@/components/site-shell';
import { ProductCard } from '@/components/product';
import { VehicleMark } from '@/components/vehicle-mark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { commerce, customerDiscount } from '@/lib/commerce';
import { findMake, findModel, vehicleMakes } from '@/lib/vehicles';
import type { SearchResult } from '@/lib/types';
export const dynamic = 'force-dynamic';

/** Pre-render the curated make/model pairs so the directory is crawlable. */
export function generateStaticParams() {
  return vehicleMakes.flatMap((make) => make.models.map((model) => ({ make: make.slug, model: model.slug })));
}

/** Title the page for the exact car, without claiming the parts fit it. */
export async function generateMetadata({ params }: { params: Promise<{ make: string; model: string }> }) {
  const { make: makeSlug, model: modelSlug } = await params;
  const make = findMake(makeSlug);
  const model = findModel(make, modelSlug);
  if (!make || !model) return { title: 'Модель не найдена' };
  return {
    title: `${make.name} ${model.name} — запчасти`,
    description: `Запчасти для ${make.name} ${model.name} в каталоге AUTERRA group. Совместимость подтверждает менеджер по VIN или OEM-каталогу.`,
  };
}

/** Load a bounded page of catalog items tagged for this vehicle. */
async function loadProducts(makeSlug: string, modelSlug: string) {
  const search = new URLSearchParams({ vehicle_make: makeSlug, vehicle_model: modelSlug, limit: '24' });
  try {
    return { result: (await commerce(`/auterra/search?${search}`)) as SearchResult, failed: false };
  } catch {
    return { result: null, failed: true };
  }
}

/** Render the vehicle-specific catalog page. */
export default async function VehicleModelPage({ params }: { params: Promise<{ make: string; model: string }> }) {
  const { make: makeSlug, model: modelSlug } = await params;
  const make = findMake(makeSlug);
  const model = findModel(make, modelSlug);
  if (!make || !model) notFound();

  const [{ result, failed }, discount] = await Promise.all([loadProducts(make.slug, model.slug), customerDiscount()]);
  const products = result?.products ?? [];

  return <Suspense><SiteShell><div className="container vehicles-page">
    <div className="breadcrumbs">
      <Link href="/">Каталог</Link><span>/</span>
      <Link href="/vehicles">Автомобили</Link><span>/</span>
      <Link href={`/vehicles/${make.slug}`}>{make.name}</Link><span>/</span>
      <span>{model.name}</span>
    </div>

    <div className="page-heading">
      <div className="vehicle-make-head">
        <VehicleMark slug={make.slug} monogram={make.monogram} name={make.name} size="lg" />
        <div>
          <h1>{make.name} {model.name}</h1>
          <p className="page-subtitle">Детали, размеченные для этой модели. Применяемость по VIN подтверждает менеджер.</p>
        </div>
      </div>
      {discount > 0 ? <Badge>Ваша скидка −{discount}%</Badge> : <Badge variant="secondary">Публичные цены</Badge>}
    </div>

    <div className="vehicle-actions">
      <Button asChild variant="outline"><Link href={`/vehicles/${make.slug}`}>Другая модель {make.name}</Link></Button>
      <Button asChild><Link href={`/vin?${new URLSearchParams({ part: `${make.name} ${model.name}` })}`}><ScanLine size={16} data-icon="inline-start" />Проверить по VIN</Link></Button>
    </div>

    {failed ? <Alert variant="destructive"><AlertTitle>Каталог временно недоступен</AlertTitle><AlertDescription>Не удалось получить товары для этой модели. Обновите страницу позже.</AlertDescription></Alert> : null}

    {products.length ? <>
      <div className="toolbar"><span className="toolbar-count">Подходит для {make.name} {model.name}: {result?.count ?? products.length}</span></div>
      <div className="product-grid">{products.map((product) => <ProductCard key={product.id} product={product} discountPercent={discount} />)}</div>
    </> : (!failed ? <Empty>
      <EmptyHeader>
        <EmptyTitle>Для этой модели пока нет размеченных деталей</EmptyTitle>
        <EmptyDescription>Каталог не подтверждает совместимость без проверки. Оставьте заявку — менеджер подберёт деталь по VIN или OEM-каталогу.</EmptyDescription>
      </EmptyHeader>
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline"><Link href={`/vehicles/${make.slug}`}>Выбрать другую модель</Link></Button>
        <Button asChild><Link href={`/vin?${new URLSearchParams({ part: `${make.name} ${model.name}` })}`}>Заявка на подбор</Link></Button>
      </div>
    </Empty> : null)}
  </div></SiteShell></Suspense>;
}
