'use client';
// Compact utilitarian VIN / FRAME lookup bar docked above the catalog without hero-banner clutter.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const QUICK_TERMS = ['Амортизатор', 'Колодки', 'Диск тормозной', 'Фильтр', 'Свечи'];

/** Route a pasted VIN or Japanese FRAME directly to real decoding on /vin without exposing it in URLs. */
export function VinQuickBar() {
  const [value, setValue] = useState('');
  const router = useRouter();

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const clean = value.trim().toUpperCase().replace(/\s+/g, '');
    if (clean.length >= 5) {
      try { sessionStorage.setItem('auterra-vin-draft', clean.slice(0, 30)); } catch { /* Storage optional. */ }
    }
    router.push('/vin');
  }

  return <section className="vin-strip" aria-label="Быстрый поиск по VIN и популярным узлам">
    <form onSubmit={handleSubmit} className="vin-strip-form">
      <label htmlFor="quick-vin-input" className="vin-strip-label">
        <ScanLine size={16} className="text-primary shrink-0" aria-hidden="true" />
        <span>Поиск по VIN / FRAME</span>
      </label>
      <Input
        id="quick-vin-input"
        value={value}
        onChange={(e) => setValue(e.target.value.toUpperCase())}
        placeholder="Например: 4T1BF1FK5EU123456 или NZE141-1234567"
        maxLength={30}
        spellCheck={false}
        autoComplete="off"
        className="vin-strip-input"
      />
      <Button type="submit" variant="default" size="sm">Расшифровать</Button>
    </form>
    <div className="vin-strip-links" aria-label="Частые запросы">
      {QUICK_TERMS.map((term) => (
        <Link key={term} href={`/?${new URLSearchParams({ q: term })}`}>{term}</Link>
      ))}
    </div>
  </section>;
}
