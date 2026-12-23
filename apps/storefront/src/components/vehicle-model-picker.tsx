'use client';
// Model picker for one make: type to narrow the list, Enter opens the first match.
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Search } from 'lucide-react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import type { VehicleMake } from '@/lib/vehicles';

/** Normalize for matching so "cr v", "CR-V" and "crv" find the same model. */
function normalize(value: string) {
  return value.toLowerCase().replace(/[\s\-_.]+/g, '');
}

/** Render the filterable model grid for a make. */
export function VehicleModelPicker({ make }: { make: VehicleMake }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const needle = normalize(query);
    return needle ? make.models.filter((model) => normalize(model.name).includes(needle) || normalize(model.slug).includes(needle)) : make.models;
  }, [make.models, query]);

  return <section className="vehicle-model-picker" aria-label={`Модели ${make.name}`}>
    <div className="vehicle-model-search">
      <InputGroup>
        <InputGroupAddon><Search size={16} aria-hidden="true" /></InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(event) => setQuery(event.target.value.slice(0, 40))}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && matches[0]) {
              event.preventDefault();
              router.push(`/vehicles/${make.slug}/${matches[0].slug}`);
            }
          }}
          placeholder={`Модель ${make.name}, например ${make.models[0]?.name ?? ''}`}
          aria-label={`Найти модель ${make.name}`}
          autoComplete="off"
          spellCheck={false}
        />
      </InputGroup>
      <span className="vehicle-model-search-count" aria-live="polite">{matches.length} из {make.models.length}</span>
    </div>

    {matches.length ? <ul className="vehicle-model-grid">
      {matches.map((model) => <li key={model.slug}>
        <Link href={`/vehicles/${make.slug}/${model.slug}`} className="vehicle-model-tile">
          <span className="vehicle-model-name">{make.name} {model.name}</span>
          <span className="vehicle-model-cta">Запчасти<ArrowRight size={14} aria-hidden="true" /></span>
        </Link>
      </li>)}
    </ul> : <p className="vehicle-model-empty">Модель «{query}» не найдена в справочнике {make.name}. Подберите деталь по VIN — менеджер определит модификацию.</p>}
  </section>;
}
