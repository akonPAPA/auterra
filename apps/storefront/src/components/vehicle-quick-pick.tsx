'use client';
// Catalog entry by car: popular make logos plus a make -> model selector that opens the model page.
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { VehicleMark } from '@/components/vehicle-mark';
import { findMake, vehicleMakes } from '@/lib/vehicles';

const POPULAR = ['toyota', 'lexus', 'hyundai', 'kia', 'volkswagen', 'mercedes-benz', 'bmw', 'nissan', 'chevrolet', 'lada', 'haval', 'chery'];

/** Render the logo strip and the two-step selector. */
export function VehicleQuickPick() {
  const router = useRouter();
  const [makeSlug, setMakeSlug] = useState('');
  const [modelSlug, setModelSlug] = useState('');
  const make = findMake(makeSlug);
  const popular = POPULAR.map((slug) => findMake(slug)).filter((entry) => entry !== null);
  const sorted = [...vehicleMakes].sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  function open(event: React.FormEvent) {
    event.preventDefault();
    if (!make) return;
    router.push(modelSlug ? `/vehicles/${make.slug}/${modelSlug}` : `/vehicles/${make.slug}`);
  }

  return <section className="surface vehicle-quick-pick" aria-label="Подбор по автомобилю">
    <div className="vehicle-quick-head">
      <h2>Запчасти по марке автомобиля</h2>
      <Link href="/vehicles" className="vehicle-quick-all">Все марки<ArrowRight size={14} aria-hidden="true" /></Link>
    </div>
    <ul className="vehicle-quick-logos">
      {popular.map((entry) => <li key={entry.slug}>
        <Link href={`/vehicles/${entry.slug}`} className="vehicle-quick-logo" title={entry.name}>
          <VehicleMark slug={entry.slug} monogram={entry.monogram} name={entry.name} size="sm" />
          <span>{entry.name}</span>
        </Link>
      </li>)}
    </ul>
    <form className="vehicle-quick-form" onSubmit={open}>
      <select className="native-select" aria-label="Марка" value={makeSlug} onChange={(event) => { setMakeSlug(event.target.value); setModelSlug(''); }}>
        <option value="">Марка</option>
        {sorted.map((entry) => <option key={entry.slug} value={entry.slug}>{entry.name}</option>)}
      </select>
      <select className="native-select" aria-label="Модель" value={modelSlug} onChange={(event) => setModelSlug(event.target.value)} disabled={!make}>
        <option value="">{make ? 'Все модели' : 'Сначала марка'}</option>
        {make?.models.map((model) => <option key={model.slug} value={model.slug}>{model.name}</option>)}
      </select>
      <Button type="submit" disabled={!make}>Показать запчасти<ArrowRight data-icon="inline-end" /></Button>
    </form>
  </section>;
}
