'use client';
// Compose accessible catalog/service menus with nested part groups and a compact mobile navigation sheet.
import Link from 'next/link';
import { useState } from 'react';
import { Menu, ScanLine, LifeBuoy, ChevronDown, Car } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from '@/components/ui/dropdown-menu';
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { partGroups } from '@/lib/navigation';

/** Offer direct category access and nested common part names without sending users through extra pages. */
export function CatalogMenu() {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button className="catalog-button" size="lg"><Menu data-icon="inline-start" />Каталог<ChevronDown data-icon="inline-end" /></Button></DropdownMenuTrigger><DropdownMenuContent align="start" className="w-72"><DropdownMenuGroup><DropdownMenuLabel>Каталог запчастей</DropdownMenuLabel><DropdownMenuItem asChild><Link href="/">Все детали</Link></DropdownMenuItem>{partGroups.map(group => <DropdownMenuSub key={group.id}><DropdownMenuSubTrigger>{group.name}</DropdownMenuSubTrigger><DropdownMenuSubContent><DropdownMenuGroup><DropdownMenuItem asChild><Link href={`/?category=${group.id}`}>Весь раздел</Link></DropdownMenuItem>{group.items.map(item => <DropdownMenuItem asChild key={item}><Link href={`/?${new URLSearchParams({ q: item })}`}>{item}</Link></DropdownMenuItem>)}</DropdownMenuGroup></DropdownMenuSubContent></DropdownMenuSub>)}</DropdownMenuGroup><DropdownMenuSeparator /><DropdownMenuGroup><DropdownMenuItem asChild><Link href="/vehicles"><Car />Подбор по марке авто</Link></DropdownMenuItem><DropdownMenuItem asChild><Link href="/vin"><ScanLine />Подбор по VIN / FRAME</Link></DropdownMenuItem></DropdownMenuGroup></DropdownMenuContent></DropdownMenu>;
}

/** Keep customer guidance discoverable inside the dark utility strip without crowding the main header. */
export function ServiceMenu() {
  return <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="utility-link"><LifeBuoy size={15} aria-hidden="true" /><span>Помощь</span><ChevronDown size={13} aria-hidden="true" /></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuGroup><DropdownMenuLabel>Покупателям</DropdownMenuLabel><DropdownMenuItem asChild><Link href="/help">Как заказать</Link></DropdownMenuItem><DropdownMenuItem asChild><Link href="/help#delivery">Доставка и получение</Link></DropdownMenuItem><DropdownMenuItem asChild><Link href="/privacy">Обработка данных</Link></DropdownMenuItem></DropdownMenuGroup></DropdownMenuContent></DropdownMenu>;
}

/** Preserve all navigation choices on phones with native links and automatic sheet closure after selection. */
export function MobileMenu() {
  const [open, setOpen] = useState(false);
  return <Sheet open={open} onOpenChange={setOpen}><SheetTrigger asChild><button type="button" className="mobile-menu" aria-label="Открыть меню"><Menu size={20} /></button></SheetTrigger><SheetContent side="left" className="overflow-y-auto"><SheetHeader><SheetTitle>AUTERRA group</SheetTitle><SheetDescription>Каталог запчастей, подбор по VIN и помощь</SheetDescription></SheetHeader><nav className="mobile-menu-links" aria-label="Мобильное меню" onClick={event => { if ((event.target as HTMLElement).closest('a')) setOpen(false); }}><Link href="/">Все запчасти</Link><Link href="/vehicles">Подбор по марке авто</Link><Link href="/vin">Подбор по VIN / FRAME</Link>{partGroups.map(group => <Link key={group.id} href={`/?category=${group.id}`}>{group.name}</Link>)}<Link href="/checkout">Корзина и оформление</Link><Link href="/account">Кабинет и скидка</Link><Link href="/help">Как заказать и получить</Link><Link href="/privacy">Обработка данных</Link></nav></SheetContent></Sheet>;
}
