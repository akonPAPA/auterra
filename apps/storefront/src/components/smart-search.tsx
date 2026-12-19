'use client';
// SmartSearch: debounced typo-tolerant suggestions, automatic VIN & Japanese FRAME detection, and native GET fallback.
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, LoaderCircle, X } from 'lucide-react';
import { Command, CommandInput, CommandList, CommandGroup, CommandItem } from '@/components/ui/command';
import { Button } from '@/components/ui/button';
import type { SearchResult } from '@/lib/types';
import { formatProductLabel } from '@/lib/format-product';

/** Offer keyboard-accessible suggestions with one short request after typing stops, never a request per keystroke. */
export function SmartSearch() {
  const params = useSearchParams(); const initial = params.get('q') || ''; const router = useRouter();
  const [query, setQuery] = useState(initial); const [open, setOpen] = useState(false); const [active, setActive] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null); const [pending, setPending] = useState(false); const [error, setError] = useState('');
  const keyboardSelection = useRef(false); const input = useRef<HTMLInputElement>(null);
  const compact = query.replace(/\s+/g, '').toUpperCase();
  const vinCandidate = /^[A-HJ-NPR-Z0-9]{17}$/.test(compact);
  const frameCandidate = /^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(compact);
  const vehicleCandidate = vinCandidate || frameCandidate;

  useEffect(() => { setQuery(initial); setOpen(false); }, [initial]);
  useEffect(() => {
    setResult(null); setError(''); keyboardSelection.current = false;
    if (query.trim().length < 2 || !open || vehicleCandidate) { setPending(false); return; }
    const controller = new AbortController(); setPending(true);
    const timer = setTimeout(async () => {
      try { const response = await fetch(`/api/search?${new URLSearchParams({ q: query.trim() })}`, { signal: controller.signal }); if (!response.ok) throw new Error('Подсказки временно недоступны. Нажмите «Найти».'); const data: SearchResult = await response.json(); if (!controller.signal.aborted) setResult(data); }
      catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
      finally { if (!controller.signal.aborted) setPending(false); }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, open, vehicleCandidate]);

  /** Route VIN/FRAME directly to the intelligent decoder without exposing the identifier in URL query strings. */
  function submit(event?: React.FormEvent) {
    event?.preventDefault();
    setOpen(false);
    if (vehicleCandidate) {
      try { sessionStorage.setItem('auterra-vin-draft', compact); } catch { /* Optional browser storage. */ }
      router.push('/vin');
      return;
    }
    router.push(`/?${new URLSearchParams({ q: query.trim() })}`);
  }

  /** Let a customer explicitly search a long article instead of forcing every identifier into VIN selection. */
  function searchAsArticle() { setOpen(false); router.push(`/?${new URLSearchParams({ q: query.trim() })}`); }

  /** Let arrows select suggestions, Enter submit search by default, and Escape dismiss without losing input. */
  function keyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { keyboardSelection.current = true; setOpen(true); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); }
    if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (keyboardSelection.current && open && active === 'as-article') { searchAsArticle(); return; }
      const selected = keyboardSelection.current && open ? result?.products.find(p => p.id === active) : null;
      if (selected) { setOpen(false); router.push(`/products/${selected.handle}`); } else submit();
    }
  }

  const hint = vehicleCandidate
    ? `Похоже на ${frameCandidate ? 'номер кузова FRAME' : 'VIN-код'}. Нажмите Enter — откроем автоматическую расшифровку и подбор без отправки номера в URL.`
    : pending
      ? <><LoaderCircle className="search-spinner" size={14} /> Ищем…</>
      : error || (result?.interpretation
        ? `Распознана раскладка: ${result.interpretation}`
        : result?.approximate
          ? result.suggested_query
            ? `Показаны результаты для «${result.suggested_query}» — проверьте артикул`
            : 'Похожие варианты — проверьте артикул'
          : 'Enter — все результаты · ↓ — выбрать деталь');

  return <form action="/" role="search" onSubmit={submit} className="smart-search" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <Command label="Умный поиск по каталогу" shouldFilter={false} loop value={active} onValueChange={setActive} className="search-command">
      <div className="search-entry"><CommandInput id="site-search-input" ref={input} name="q" value={query} onValueChange={setQuery} onFocus={() => setOpen(true)} onKeyDown={keyDown} autoComplete="off" maxLength={120} placeholder="Деталь, артикул, бренд, VIN или FRAME…" aria-label="Умный поиск по каталогу" aria-expanded={open && query.trim().length >= 2} />
        {query ? <Button type="button" variant="ghost" size="icon" aria-label="Очистить поиск" onClick={() => { setQuery(''); input.current?.focus(); }}><X /></Button> : null}<Button type="submit">Найти</Button>
      </div>
      <CommandList hidden={!open || query.trim().length < 2} className="search-suggestions" label="Подсказки поиска">
        <div className="search-hint" role="status">{hint}</div>
        {result?.products.length ? <CommandGroup heading="Товары">{result.products.map(product => {
          const label = formatProductLabel({ title: product.title, article: product.article, model: product.model, brand: product.brand });
          return <CommandItem key={product.id} value={product.id} onSelect={() => { setOpen(false); router.push(`/products/${product.handle}`); }}><div className="suggestion-copy"><strong>{label}</strong><span>{product.price === null ? 'Цена по запросу' : `${new Intl.NumberFormat('ru-KZ').format(product.price)} ₸`}</span></div><ArrowUpRight /></CommandItem>;
        })}</CommandGroup> : !pending && !error && !vehicleCandidate ? <p className="search-hint">Ничего не нашли. Попробуйте название узла или подбор по VIN.</p> : null}
        <CommandGroup><CommandItem value="all-results" onSelect={() => submit()}>{vehicleCandidate ? `Расшифровать ${frameCandidate ? 'FRAME' : 'VIN'} и подобрать деталь` : 'Все результаты'}{result ? ` (${result.count})` : ''}<ArrowUpRight /></CommandItem>{vehicleCandidate ? <CommandItem value="as-article" onSelect={searchAsArticle}>Это артикул — искать в каталоге<ArrowUpRight /></CommandItem> : null}</CommandGroup>
      </CommandList>
    </Command>
  </form>;
}
