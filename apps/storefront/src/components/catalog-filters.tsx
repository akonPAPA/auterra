'use client';
// Apply Kaspi-style category tree, price ranges and brand filters through the URL for shareable SSR results.
import Link from 'next/link';
import { useId, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronRight, SlidersHorizontal, RotateCcw } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Field, FieldGroup, FieldLabel, FieldSet, FieldLegend } from '@/components/ui/field';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetTrigger } from '@/components/ui/sheet';
import { categories, partGroups } from '@/lib/navigation';
import type { SearchFacets } from '@/lib/types';

type FilterProps = {
  brands: string[];
  facets?: SearchFacets;
  onCategorySelect?: () => void;
};

/** Render collapsible category tree with counts, price range checkboxes and multi-brand selectors. */
function Filters({ brands, facets, onCategorySelect }: FilterProps) {
  const params = useSearchParams();
  const router = useRouter();
  const selectedBrands = params.getAll('brand');
  const selectedPrices = params.getAll('price');
  const activeCategory = params.get('category') || '';
  const filterId = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => (activeCategory ? { [activeCategory]: true } : {}));

  const hasActiveFilters = Boolean(activeCategory || selectedBrands.length || selectedPrices.length || params.get('q'));

  /** Toggle one multi-value URL facet (brand or price) while preserving other params and resetting page. */
  function toggleFacet(key: 'brand' | 'price', value: string, checked: boolean) {
    const next = new URLSearchParams(params.toString());
    const current = next.getAll(key);
    next.delete(key);
    next.delete('page');
    for (const entry of checked ? [...current, value] : current.filter((item) => item !== value)) next.append(key, entry);
    router.push(`/?${next}`);
  }

  /** Build a category URL that keeps active query/brand/price filters intact. */
  function categoryHref(id: string) {
    const next = new URLSearchParams(params.toString());
    next.delete('page');
    if (id) next.set('category', id); else next.delete('category');
    const qs = next.toString();
    return qs ? `/?${qs}` : '/';
  }

  const brandRows = facets?.brands?.length
    ? facets.brands
    : brands.map((name) => ({ name, count: undefined as number | undefined }));

  const priceRows = facets?.price_ranges || [];

  return <div className="filters">
    <div className="filter-tree-head">
      <Link href={categoryHref('')} onClick={onCategorySelect} className={activeCategory === '' ? 'active' : ''}>
        Все категории
        {facets ? <span className="facet-count">({facets.total_in_query})</span> : null}
      </Link>
    </div>

    <nav className="filter-categories kaspi-tree" aria-label="Категории товаров">
      {categories.filter((c) => c.id !== '').map((category) => {
        const group = partGroups.find((g) => g.id === category.id);
        const count = facets?.categories?.[category.id];
        const isOpen = expanded[category.id] || activeCategory === category.id;
        return <div key={category.id} className="tree-branch">
          <div className="tree-row">
            <button
              type="button"
              className="tree-toggle"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? 'Свернуть' : 'Развернуть'} ${category.name}`}
              onClick={() => setExpanded((prev) => ({ ...prev, [category.id]: !isOpen }))}
            >
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <Link href={categoryHref(category.id)} onClick={onCategorySelect} className={activeCategory === category.id ? 'active' : ''}>
              <span>{category.name}</span>
              {count !== undefined ? <span className="facet-count">({count})</span> : null}
            </Link>
          </div>
          {isOpen && group?.items.length ? <ul className="tree-children">
            {group.items.map((subItem) => <li key={subItem}>
              <Link href={`/?${new URLSearchParams({ q: subItem, category: category.id })}`} onClick={onCategorySelect}>
                {subItem}
              </Link>
            </li>)}
          </ul> : null}
        </div>;
      })}
    </nav>

    {priceRows.length ? <>
      <Separator />
      <FieldSet className="mt-5">
        <FieldLegend variant="label">Цена</FieldLegend>
        <FieldGroup className="gap-2.5">
          {priceRows.map((bucket) => <Field orientation="horizontal" key={bucket.id}>
            <Checkbox
              id={`${filterId}-price-${bucket.id}`}
              checked={selectedPrices.includes(bucket.id)}
              onCheckedChange={(checked) => toggleFacet('price', bucket.id, checked === true)}
            />
            <FieldLabel htmlFor={`${filterId}-price-${bucket.id}`} className="facet-label">
              <span>{bucket.label}</span>
              <span className="facet-count">({bucket.count})</span>
            </FieldLabel>
          </Field>)}
        </FieldGroup>
      </FieldSet>
    </> : null}

    <Separator className="mt-5" />
    <FieldSet className="mt-5">
      <FieldLegend variant="label">Бренд</FieldLegend>
      <FieldGroup className="gap-2.5">
        {brandRows.map((row) => <Field orientation="horizontal" key={row.name}>
          <Checkbox
            id={`${filterId}-brand-${row.name}`}
            checked={selectedBrands.includes(row.name)}
            onCheckedChange={(checked) => toggleFacet('brand', row.name, checked === true)}
          />
          <FieldLabel htmlFor={`${filterId}-brand-${row.name}`} className="facet-label">
            <span>{row.name}</span>
            {row.count !== undefined ? <span className="facet-count">({row.count})</span> : null}
          </FieldLabel>
        </Field>)}
      </FieldGroup>
    </FieldSet>

    {hasActiveFilters ? <Button asChild variant="outline" size="sm" className="mt-5 w-full">
      <Link href="/" onClick={onCategorySelect}><RotateCcw size={14} data-icon="inline-start" />Сбросить фильтры</Link>
    </Button> : null}
  </div>;
}

/** Keep one filter implementation for the desktop sidebar and the mobile Sheet. */
export function CatalogFilters({ brands, facets }: { brands: string[]; facets?: SearchFacets }) {
  return <aside className="desktop-filters"><Filters brands={brands} facets={facets} /></aside>;
}

/** Provide the same filter controls on small screens without squeezing the product grid. */
export function MobileFilters({ brands, facets }: { brands: string[]; facets?: SearchFacets }) {
  const [open, setOpen] = useState(false);
  return <Sheet open={open} onOpenChange={setOpen}><SheetTrigger asChild><Button variant="outline" className="mobile-filter"><SlidersHorizontal data-icon="inline-start" />Фильтры</Button></SheetTrigger><SheetContent side="left" className="overflow-y-auto"><SheetHeader><SheetTitle>Фильтры</SheetTitle><SheetDescription>Категория, цена и бренд детали</SheetDescription></SheetHeader><Filters brands={brands} facets={facets} onCategorySelect={() => setOpen(false)} /><Button className="mx-4 mt-4" onClick={() => setOpen(false)}>Показать товары</Button></SheetContent></Sheet>;
}

/** Sort by relevance, name or known price while preserving all selected filters. */
export function CatalogSort() {
  const params = useSearchParams(); const router = useRouter();
  return <select aria-label="Сортировка товаров" value={params.get('sort') || (params.get('q') ? 'relevance' : 'name')} onChange={e => { const next = new URLSearchParams(params.toString()); next.set('sort', e.target.value); next.delete('page'); router.push(`/?${next}`); }}><option value="relevance">По соответствию</option><option value="name">По названию</option><option value="price_asc">Сначала дешевле</option><option value="price_desc">Сначала дороже</option></select>;
}

/** Removable pills above the product grid so active search, category, brand and price filters stay transparent. */
export function ActiveFilterChips({ facets }: { facets?: SearchFacets }) {
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get('q') || '';
  const category = params.get('category') || '';
  const brands = params.getAll('brand');
  const prices = params.getAll('price');
  if (!query && !category && !brands.length && !prices.length) return null;

  const priceLabels = new Map((facets?.price_ranges || []).map((r) => [r.id, r.label]));
  const categoryName = categories.find((c) => c.id === category)?.name || category;

  function remove(key: string, value?: string) {
    const next = new URLSearchParams(params.toString());
    next.delete('page');
    if (value === undefined) {
      next.delete(key);
    } else {
      const remaining = next.getAll(key).filter((item) => item !== value);
      next.delete(key);
      for (const item of remaining) next.append(key, item);
    }
    const qs = next.toString();
    router.push(qs ? `/?${qs}` : '/');
  }

  return <div className="active-chips" role="region" aria-label="Активные фильтры">
    {query ? <button type="button" className="filter-chip" onClick={() => remove('q')}>Поиск: «{query}» <span aria-hidden="true">×</span></button> : null}
    {category ? <button type="button" className="filter-chip" onClick={() => remove('category')}>{categoryName} <span aria-hidden="true">×</span></button> : null}
    {prices.map((id) => <button type="button" key={`price-${id}`} className="filter-chip" onClick={() => remove('price', id)}>Цена: {priceLabels.get(id) || id} <span aria-hidden="true">×</span></button>)}
    {brands.map((brand) => <button type="button" key={`brand-${brand}`} className="filter-chip" onClick={() => remove('brand', brand)}>{brand} <span aria-hidden="true">×</span></button>)}
    <Link href="/" className="filter-chip-clear">Сбросить все</Link>
  </div>;
}
