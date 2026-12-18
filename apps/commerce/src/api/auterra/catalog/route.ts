// Expose a deliberately small public product projection, never internal ERP or HR records.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';

/** Return published products with explicit source/freshness semantics for a quote-only storefront. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve('query');
  const { data } = await query.graph({ entity: 'product', fields: ['id', 'title', 'handle', 'description', 'thumbnail', 'metadata', 'status', 'variants.id', 'variants.sku', 'variants.title', 'categories.id', 'categories.name', 'categories.handle'], filters: { status: 'published' } });
  const products = data.map((p: any) => ({
    id: p.id, handle: p.handle, title: p.title, description: p.description,
    thumbnail: p.thumbnail, brand: String(p.metadata?.brand || ''),
    article: p.variants?.[0]?.sku || '', variant_id: p.variants?.[0]?.id,
    category: p.categories?.[0]?.handle || 'other', category_name: p.categories?.[0]?.name || 'Прочее',
    demo: p.metadata?.demo === true, price: p.metadata?.public_price ?? null,
    image_index: p.metadata?.image_index ?? null,
    currency: 'KZT', availability: 'unconfirmed',
  }));
  res.json({ products, checkout_enabled: false });
}
