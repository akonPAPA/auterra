// Model list for one make, with a catalog shortcut per model.
import Link from 'next/link';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { SiteShell } from '@/components/site-shell';
import { VehicleMark } from '@/components/vehicle-mark';
import { VehicleModelPicker } from '@/components/vehicle-model-picker';
import { vehicleMakes, findMake } from '@/lib/vehicles';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScanLine } from 'lucide-react';

/** Pre-render every curated make; unknown slugs still resolve through the same notFound path. */
export function generateStaticParams() {
  return vehicleMakes.map((make) => ({ make: make.slug }));
}

/** Give each make an indexable title without implying fitment. */
export async function generateMetadata({ params }: { params: Promise<{ make: string }> }) {
  const make = findMake((await params).make);
  if (!make) return { title: 'Марка не найдена' };
  return {
    title: `Запчасти ${make.name} — выбор модели`,
    description: `Выберите модель ${make.name} и перейдите к подходящим запчастям AUTERRA group. Совместимость подтверждает менеджер.`,
  };
}

/** Render the model grid for one make. */
export default async function VehicleMakePage({ params }: { params: Promise<{ make: string }> }) {
  const make = findMake((await params).make);
  if (!make) notFound();

  return <Suspense><SiteShell><div className="container vehicles-page">
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><Link href="/vehicles">Автомобили</Link><span>/</span><span>{make.name}</span></div>
    <div className="page-heading">
      <div className="vehicle-make-head">
        <VehicleMark slug={make.slug} monogram={make.monogram} name={make.name} size="lg" />
        <div><h1>{make.name}</h1><p className="page-subtitle">{make.country} · моделей: {make.models.length}</p></div>
      </div>
      <Badge variant="secondary">Навигация по каталогу</Badge>
    </div>

    <h2 className="vehicle-step-title">Выберите модель {make.name}</h2>
    <VehicleModelPicker make={make} />

    <section className="surface vehicle-fallback">
      <div>
        <h2>Другой модели нет в списке?</h2>
        <p className="catalog-note">Введите VIN — определим модификацию точнее, чем по названию модели.</p>
      </div>
      <div className="vehicle-fallback-actions">
        <Button asChild variant="outline"><Link href="/vehicles">Все марки</Link></Button>
        <Button asChild><Link href="/vin"><ScanLine size={16} data-icon="inline-start" />Подбор по VIN</Link></Button>
      </div>
    </section>
  </div></SiteShell></Suspense>;
}
