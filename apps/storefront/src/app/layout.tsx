// Provide the public storefront's document metadata, global theme and accessible toast region.
import type { Metadata } from 'next';
import { Toaster } from 'sonner';
import './globals.css';
export const metadata: Metadata = { title: { default: 'AUTERRA — автозапчасти', template: '%s | AUTERRA' }, description: 'Каталог автозапчастей AUTERRA. Поиск по артикулу, бренду и названию, заявка на подбор и покупку.' };

/** Wrap all public pages in the shared Russian-language storefront document. */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body>{children}<Toaster richColors position="bottom-right" /></body></html>;
}
