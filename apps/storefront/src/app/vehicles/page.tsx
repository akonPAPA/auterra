// Make directory: browse by car make, then drill into a model.
import Link from 'next/link';
import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
import { VehicleMark } from '@/components/vehicle-mark';
import { vehicleMakes, totalModels } from '@/lib/vehicles';
import { plural } from '@/lib/plural';
import { ScanLine, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
export const metadata = { title: 'Подбор по марке автомобиля', description: 'Выберите марку и модель автомобиля, чтобы перейти к подходящим запчастям AUTERRA group.' };

/** Group makes by country so a long list stays scannable on desktop and mobile. */
function groupByCountry() {
  const groups = new Map<string, typeof vehicleMakes>();
  for (const make of vehicleMakes) {
    const list = groups.get(make.country) ?? [];
    list.push(make);
    groups.set(make.country, list);
  }
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ru'));
}

/** Render the make grid with honest counts and a VIN fallback for anything not listed. */
export default function VehiclesPage() {
  return <Suspense><SiteShell><div className="container vehicles-page">
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><span>Автомобили</span></div>
    <div className="page-heading"><div>
      <h1>Выберите марку автомобиля</h1>
      <p className="page-subtitle">Марок: {vehicleMakes.length} · моделей: {totalModels()}. Совместимость конкретной детали подтверждает менеджер.</p>
    </div><Badge variant="secondary">Навигация по каталогу</Badge></div>

    {groupByCountry().map(([country, makes]) => <section key={country} className="vehicle-group" aria-label={`Марки: ${country}`}>
      <h2 className="vehicle-group-title">{country}</h2>
      <ul className="vehicle-make-grid">
        {makes.map((make) => <li key={make.slug}>
          <Link href={`/vehicles/${make.slug}`} className="vehicle-make-tile">
            <VehicleMark slug={make.slug} monogram={make.monogram} name={make.name} />
            <span className="vehicle-make-name">{make.name}</span>
            <span className="vehicle-make-count">{make.models.length} {plural(make.models.length, 'модель', 'модели', 'моделей')}</span>
          </Link>
        </li>)}
      </ul>
    </section>)}

    <section className="surface vehicle-fallback">
      <div>
        <h2>Нет вашей марки в списке?</h2>
        <p className="catalog-note">Подберите деталь по VIN или FRAME — менеджер проверит совместимость по оригинальному каталогу производителя.</p>
      </div>
      <Button asChild><Link href="/vin"><ScanLine size={16} data-icon="inline-start" />Подбор по VIN<ArrowRight size={15} data-icon="inline-end" /></Link></Button>
    </section>
  </div></SiteShell></Suspense>;
}
