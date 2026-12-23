// Load a bounded public product projection in pages, then share its search index across concurrent readers.
import type { MedusaContainer } from '@medusajs/framework/types';
import { CatalogIndex } from './catalog-search';
import { createCatalogCache } from './catalog-cache';
export type PublicProduct = { id: string; handle: string; title: string; description: string; thumbnail: string | null; brand: string; article: string; model: string; vehicle_makes: string[]; vehicle_models: string[]; variant_id: string; category: string; category_name: string; demo: boolean; price: number | null; image_index: number | null; currency: string; availability: string; search_aliases?: string[] };
const cache = createCatalogCache<{ products: PublicProduct[]; index: CatalogIndex<PublicProduct> }>();
const fields = ['id', 'title', 'handle', 'description', 'thumbnail', 'metadata', 'variants.id', 'variants.sku', 'variants.price_set.prices.amount', 'variants.price_set.prices.currency_code', 'variants.price_set.prices.price_list_id', 'variants.price_set.prices.min_quantity', 'variants.price_set.prices.max_quantity', 'variants.price_set.prices.price_rules.attribute', 'categories.name', 'categories.handle'];

/** Exclude customer-specific price lists and quantity rules from the generic public price. */
function publicPrice(prices: any[]) {
  const base = prices.filter(p => p.currency_code === 'kzt' && !p.price_list_id && !p.min_quantity && !p.max_quantity && !p.price_rules?.length);
  return base.length === 1 && Number(base[0].amount) > 0 ? Number(base[0].amount) : null;
}
/** Read a bounded string array from product metadata without trusting its type. */
function metadataList(value: unknown, limit = 10, max = 60) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry.trim()).slice(0, limit).map((entry: string) => entry.trim().slice(0, max)) : [];
}

/** Read published products once per TTL; never cache carts, requests, VINs or customer records here. */
export function getPublicCatalog(scope: MedusaContainer) {
  return cache.get(async () => {
    const query = scope.resolve('query'); const products: PublicProduct[] = [];
    for (let skip = 0; skip < 20000; skip += 250) {
      const { data } = await query.graph({ entity: 'product', fields, filters: { status: 'published' }, pagination: { skip, take: 250, order: { id: 'ASC' } } });
      for (const p of data as any[]) products.push({ id: p.id, handle: p.handle, title: p.title, description: p.description || '', thumbnail: p.thumbnail, brand: String(p.metadata?.brand || ''), article: String(p.metadata?.public_article || p.variants?.[0]?.sku || ''), model: String(p.metadata?.model || p.metadata?.vehicle_model || ''), vehicle_makes: metadataList(p.metadata?.vehicle_makes), vehicle_models: metadataList(p.metadata?.vehicle_models), variant_id: p.variants?.[0]?.id, category: p.categories?.[0]?.handle || 'other', category_name: p.categories?.[0]?.name || 'Прочее', demo: p.metadata?.demo === true, price: publicPrice(p.variants?.[0]?.price_set?.prices || []), image_index: p.metadata?.image_index ?? null, currency: 'KZT', availability: 'unconfirmed', search_aliases: Array.isArray(p.metadata?.search_aliases) ? p.metadata.search_aliases.filter((value: unknown) => typeof value === 'string').slice(0, 20).map((value: string) => value.slice(0, 60)) : [] });
      if (data.length < 250) return { products, index: new CatalogIndex(products) };
    }
    throw new Error('Public catalog exceeds the current 20,000 product index capacity');
  });
}
/** Make committed or partially failed imports visible to the next public reader immediately. */
export function invalidatePublicCatalog() { cache.invalidate(); }
