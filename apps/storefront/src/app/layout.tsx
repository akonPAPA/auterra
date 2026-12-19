// Provide the public storefront's SEO metadata, OpenGraph, Inter typography, favicon, mobile viewport and toast region.
import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { Toaster } from 'sonner';
import { publicOrigin } from '@/lib/seo';
import './globals.css';

const inter = Inter({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-inter',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0C0E12',
};

const origin = publicOrigin();

export const metadata: Metadata = {
  metadataBase: origin ? new URL(origin) : undefined,
  title: { default: 'AUTERRA group — автозапчасти и подбор по VIN', template: '%s | AUTERRA group' },
  description: 'Интернет-каталог автозапчастей AUTERRA group. Автоматический умный поиск по артикулу, бренду и названию, расшифровка VIN / FRAME и быстрая заявка.',
  keywords: ['автозапчасти', 'AUTERRA group', 'подбор по VIN', 'подбор по FRAME', 'запчасти Казахстан', 'KYB', 'BREMBO', 'BOSCH', 'MANN-FILTER'],
  robots: { index: true, follow: true, googleBot: { index: true, follow: true } },
  openGraph: {
    type: 'website',
    locale: 'ru_KZ',
    siteName: 'AUTERRA group',
    title: 'AUTERRA group — автозапчасти и подбор по VIN',
    description: 'Точные артикулы, умный поиск с исправлением опечаток и подбор запчастей по VIN / FRAME.',
  },
  twitter: {
    card: 'summary',
    title: 'AUTERRA group — автозапчасти',
    description: 'Точные артикулы, умный поиск и подбор запчастей по VIN / FRAME.',
  },
  icons: {
    icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
};

/** Wrap all public pages in the shared Russian-language storefront document. */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru" className={inter.variable} data-scroll-behavior="smooth"><body>{children}<Toaster richColors position="bottom-right" /></body></html>;
}
