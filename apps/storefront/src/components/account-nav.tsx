'use client';
// Cabinet navigation; active state is derived from the pathname so deep links stay correct.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { User, BadgePercent, ClipboardList, ShieldCheck, MessageSquareText } from 'lucide-react';

const links = [
  { href: '/account', label: 'Обзор', icon: BadgePercent },
  { href: '/account/profile', label: 'Профиль', icon: User },
  { href: '/account/requests', label: 'Мои заявки', icon: ClipboardList },
  { href: '/account/reviews', label: 'Мои отзывы', icon: MessageSquareText },
  { href: '/account/security', label: 'Безопасность', icon: ShieldCheck },
];

/** Render the cabinet tabs; on mobile they scroll horizontally instead of stacking. */
export function AccountNav() {
  const pathname = usePathname();
  return <nav className="account-nav" aria-label="Кабинет">
    {links.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className={`account-nav-link${pathname === href ? ' active' : ''}`} aria-current={pathname === href ? 'page' : undefined}>
      <Icon size={16} aria-hidden="true" />
      <span>{label}</span>
    </Link>)}
  </nav>;
}
