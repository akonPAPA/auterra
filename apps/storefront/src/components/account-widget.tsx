'use client';
// Account entry point in the utility strip: a login link for guests, a menu for signed-in customers.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { User, LogIn, LogOut, BadgePercent, ClipboardList, ShieldCheck } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export type AccountSummary = { name: string; email: string; discount_percent: number } | null;

/** Render either the login affordance or the customer menu; it never shows a discount it did not receive from the server. */
export function AccountWidget({ account, compact = false }: { account: AccountSummary; compact?: boolean }) {
  const router = useRouter();

  if (!account) {
    return <Link href="/login" className={compact ? 'account-pill account-pill-compact' : 'utility-link'} aria-label="Войти в аккаунт">
      <LogIn size={14} aria-hidden="true" />
      <span>Войти</span>
    </Link>;
  }

  /** Log out through the server so both the local and Keycloak sessions end. */
  async function logout() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await response.json().catch(() => ({ redirect: '/' }));
      router.push(typeof data.redirect === 'string' ? data.redirect : '/');
    } catch {
      router.push('/');
    }
  }

  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <button type="button" className={compact ? 'account-pill account-pill-compact' : 'utility-link'} aria-label={`Аккаунт ${account.email || account.name}`}>
        <User size={14} aria-hidden="true" />
        <span>{account.name || 'Кабинет'}</span>
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-60">
      <DropdownMenuLabel>
        <span className="account-menu-email">{account.email}</span>
        {account.discount_percent > 0 ? <span className="account-menu-discount">Скидка −{account.discount_percent}%</span> : null}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem asChild><Link href="/account"><BadgePercent size={15} />Кабинет и скидка</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/account/requests"><ClipboardList size={15} />Мои заявки</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/account/security"><ShieldCheck size={15} />Безопасность</Link></DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { void logout(); }}><LogOut size={15} />Выйти</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}
