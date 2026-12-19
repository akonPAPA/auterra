// Expose a deliberately small public product projection, never internal ERP or HR records.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { getPublicCatalog } from '../../../lib/public-catalog';

/** Return published products with explicit source/freshness semantics for a quote-only storefront. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { products } = await getPublicCatalog(req.scope);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ products, checkout_enabled: false });
}
