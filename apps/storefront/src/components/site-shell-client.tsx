'use client';
// Restrained utilitarian AUTERRA group storefront shell for PC desktop and mobile.
import Link from 'next/link';
import { usePathname, useSearchParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ClipboardCheck, LayoutGrid, MapPin, ScanLine, Search, ShoppingBag, ChevronDown, ArrowRight, Car, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { BrandLogo } from './brand-logo';
import { SmartSearch } from './smart-search';
import { CatalogMenu, MobileMenu, ServiceMenu } from './catalog-menu';
import { AccountWidget, type AccountSummary } from './account-widget';
import { categories } from '@/lib/navigation';
import { CITIES, StoreProvider, useStore } from './store-provider';
import { CartSheet } from './cart-sheet';

/** Export the official AUTERRA group vector logo mark. */
export function Logo({ tone = 'dark', compact = false }: { tone?: 'dark' | 'light'; compact?: boolean }) {
  return <BrandLogo tone={tone} compact={compact} />;
}

/** City selector persisted across catalog, checkout and VIN forms. */
function CityWidget({ compact = false }: { compact?: boolean }) {
  const { city, setCity } = useStore();
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" className={compact ? 'city-pill-mobile' : 'city-pill-dark'} aria-label={`Выбрать город, сейчас ${city}`}>
        <MapPin size={14} aria-hidden="true" />
        <span>{city}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-48">
      <DropdownMenuLabel>Город получения</DropdownMenuLabel>
      <DropdownMenuSeparator />
      {CITIES.map((option) => <DropdownMenuItem key={option} onSelect={() => setCity(option)} className={city === option ? 'font-semibold text-primary' : ''}>{option}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** Quick status widget showing recent browser requests or opening a request by ID. */
function RequestsWidget() {
  const { recentRequests } = useStore();
  const [lookupId, setLookupId] = useState('');
  const [open, setOpen] = useState(false);
  const router = useRouter();

  function openLookup(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!trimmed) return;
    setOpen(false);
    setLookupId('');
    router.push(`/requests/${encodeURIComponent(trimmed)}`);
  }

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className="utility-link" aria-label="Статус заявок">
        <ClipboardCheck size={14} aria-hidden="true" />
        <span>Заявки{recentRequests.length ? ` (${recentRequests.length})` : ''}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80">
      <div className="requests-popover">
        <p className="font-semibold text-sm">Статусы заявок</p>
        {recentRequests.length ? <ul className="recent-request-list">
          {recentRequests.map((entry) => <li key={entry.id}>
            <Link href={`/requests/${encodeURIComponent(entry.id)}`} onClick={() => setOpen(false)}>
              <span className="recent-request-title">{entry.summary}</span>
              <span className="recent-request-meta">{entry.id.slice(0, 12)}… · {new Date(entry.created_at).toLocaleDateString('ru-KZ')}</span>
            </Link>
          </li>)}
        </ul> : <p className="text-xs text-muted-foreground my-2">Отправленные в этом браузере заявки появятся здесь.</p>}
        <form onSubmit={openLookup} className="lookup-form">
          <Input value={lookupId} onChange={(e) => setLookupId(e.target.value)} placeholder="Номер заявки…" aria-label="Номер заявки" maxLength={64} />
          <Button type="submit" size="sm" variant="outline" aria-label="Открыть заявку"><ArrowRight size={15} /></Button>
        </form>
      </div>
    </PopoverContent>
  </Popover>;
}

/** Clean non-duplicative header: slim utility strip, main brand/search/cart bar, and flat category tabs. */
function Header({ account }: { account: AccountSummary }) {
  const { cart, setOpen } = useStore();
  const params = useSearchParams();
  const pathname = usePathname();
  const selected = pathname === '/' ? params.get('category') || '' : '';
  const items = cart?.items || [];
  const count = items.reduce((n, item) => n + item.quantity, 0);
  const subtotal = items.reduce((n, item) => n + ((item.effective_unit_price ?? item.unit_price) ?? 0) * item.quantity, 0);

  return <header className="site-header">
    <div className="utility-band">
      <div className="container utility-row">
        <div className="utility-left"><CityWidget /></div>
        <div className="utility-right">
          <Link href="/help" className="utility-link">Как заказать</Link>
          <ServiceMenu />
          <RequestsWidget />
          <AccountWidget account={account} />
        </div>
      </div>
    </div>

    <div className="brand-band">
      <div className="container brand-bar-row">
        <div className="brand-bar-left">
          <MobileMenu />
          <BrandLogo tone="dark" />
          <div className="mobile-city-wrap"><CityWidget compact /></div>
        </div>

        <div className="brand-bar-search">
          <CatalogMenu />
          <SmartSearch />
        </div>

        <div className="brand-bar-actions">
          <Link href="/vehicles" className="header-vehicles-link" aria-label="Подбор по марке автомобиля">
            <Car size={18} aria-hidden="true" />
            <span>Авто</span>
          </Link>
          <button type="button" className="header-cart-btn" onClick={() => setOpen(true)} aria-label={`Корзина ${count}`}>
            <span className="header-cart-icon">
              <ShoppingBag size={18} aria-hidden="true" />
              {count > 0 ? <span className="cart-badge">{count}</span> : null}
            </span>
            <span className="header-cart-copy">
              <span className="header-cart-label">Корзина</span>
              <span className="header-cart-sub">{subtotal > 0 ? `${new Intl.NumberFormat('ru-KZ').format(subtotal)} ₸` : count > 0 ? `${count} шт.` : '0 ₸'}</span>
            </span>
          </button>
        </div>
      </div>
    </div>

    <nav className="category-nav" aria-label="Категории">
      <div className="container category-links">
        {categories.map(c => (
          <Link key={c.id} className={pathname === '/' && selected === c.id ? 'active' : ''} href={c.id ? `/?category=${c.id}` : '/'}>
            {c.name}
          </Link>
        ))}
        <Link href="/vehicles" className={`category-vehicles-link${pathname.startsWith('/vehicles') ? ' active' : ''}`}>
          <Car size={14} aria-hidden="true" />По марке авто
        </Link>
        <Link href="/vin" className={`category-vin-link${pathname === '/vin' ? ' active' : ''}`}>
          <ScanLine size={14} aria-hidden="true" />Поиск по VIN
        </Link>
      </div>
    </nav>
  </header>;
}

/** Mobile bottom tab bar for one-hand navigation on phones. */
function MobileBottomNav({ account }: { account: AccountSummary }) {
  const { cart, setOpen } = useStore();
  const pathname = usePathname();
  const router = useRouter();
  const items = cart?.items || [];
  const count = items.reduce((n, item) => n + item.quantity, 0);

  function focusSearch() {
    const el = document.getElementById('site-search-input') as HTMLInputElement | null;
    if (el) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      el.focus();
    } else {
      router.push('/');
    }
  }

  return <nav className="mobile-bottom-nav" aria-label="Мобильная навигация">
    <Link href="/" className={`mbn-item${pathname === '/' ? ' active' : ''}`}>
      <LayoutGrid size={19} aria-hidden="true" />
      <span>Каталог</span>
    </Link>
    <button type="button" className="mbn-item" onClick={focusSearch}>
      <Search size={19} aria-hidden="true" />
      <span>Поиск</span>
    </button>
    <Link href="/vehicles" className={`mbn-item${pathname.startsWith('/vehicles') ? ' active' : ''}`}>
      <Car size={19} aria-hidden="true" />
      <span>Авто</span>
    </Link>
    <Link href={account ? '/account' : '/login'} className={`mbn-item${pathname.startsWith('/account') || pathname === '/login' ? ' active' : ''}`}>
      <User size={19} aria-hidden="true" />
      <span>{account ? 'Кабинет' : 'Войти'}</span>
    </Link>
    <button type="button" className={`mbn-item${pathname === '/checkout' ? ' active' : ''}`} onClick={() => setOpen(true)} aria-label={`Корзина, товаров: ${count}`}>
      <span className="mbn-icon-wrap">
        <ShoppingBag size={19} aria-hidden="true" />
        {count > 0 ? <span className="mbn-badge">{count}</span> : null}
      </span>
      <span>Корзина</span>
    </button>
  </nav>;
}

/** Structured dark footer matching the AUTERRA group header. */
function Footer() {
  return <footer className="footer">
    <div className="container footer-columns">
      <div>
        <BrandLogo tone="dark" />
        <p className="mt-4">Каталог автозапчастей AUTERRA group: поиск по артикулу, названию и VIN / FRAME.</p>
      </div>
      <div>
        <h3>Каталог</h3>
        <ul>
          {categories.map((c) => <li key={c.id}><Link href={c.id ? `/?category=${c.id}` : '/'}>{c.name}</Link></li>)}
        </ul>
      </div>
      <div>
        <h3>Сервисы</h3>
        <ul>
          <li><Link href="/vin">Поиск по VIN / FRAME</Link></li>
          <li><Link href="/checkout">Оформление заявки</Link></li>
          <li><Link href="/help">Проверка статуса заявки</Link></li>
        </ul>
      </div>
      <div>
        <h3>Покупателям</h3>
        <ul>
          <li><Link href="/help">Как заказать</Link></li>
          <li><Link href="/help#delivery">Доставка и самовывоз</Link></li>
          <li><Link href="/privacy">Обработка данных</Link></li>
        </ul>
      </div>
    </div>
    <div className="container footer-bottom">
      <p>© 2026 AUTERRA group. Цена, наличие и применяемость подтверждаются менеджером до оплаты.</p>
    </div>
  </footer>;
}

/** Compose the public storefront shell. The account summary is resolved on the server, never from client state. */
export function SiteShellClient({ children, account = null }: { children: React.ReactNode; account?: AccountSummary }) {
  return <StoreProvider><Header account={account} /><main>{children}</main><Footer /><MobileBottomNav account={account} /><CartSheet /></StoreProvider>;
}
