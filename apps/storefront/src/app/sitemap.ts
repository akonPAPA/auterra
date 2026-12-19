// Automatically publish canonical catalog, category, VIN and product URLs for search engine crawlers.
import type { MetadataRoute } from 'next';
import { commerce } from '@/lib/commerce';
import { categories } from '@/lib/navigation';
export const dynamic = 'force-dynamic';

/** Build an up-to-date sitemap whenever a public site origin is configured. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = (process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  if (!origin) return [];
  const now = new Date();
  let products: { handle: string }[] = [];
  try {
    const data = await commerce('/auterra/catalog');
    products = Array.isArray(data?.products) ? data.products : [];
  } catch {
    products = [];
  }

  return [
    { url: origin, lastModified: now, changeFrequency: 'daily', priority: 1.0 },
    { url: `${origin}/vin`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${origin}/help`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    ...categories
      .filter((c) => c.id)
      .map((c) => ({
        url: `${origin}/?category=${encodeURIComponent(c.id)}`,
        lastModified: now,
        changeFrequency: 'daily' as const,
        priority: 0.85,
      })),
    ...products.map((p) => ({
      url: `${origin}/products/${encodeURIComponent(p.handle)}`,
      lastModified: now,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    })),
  ];
}
