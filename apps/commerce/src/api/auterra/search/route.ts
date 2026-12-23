// Serve bounded ranked pages and autocomplete results from the shared local index, without an LLM or remote search.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { getPublicCatalog } from '../../../lib/public-catalog';
/** Validate search parameters before using the shared index; never accept SQL or arbitrary filter expressions. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const params = new URL(req.originalUrl, 'http://local').searchParams;
  const q = params.get('q') || ''; const brands = params.getAll('brand'); const prices = params.getAll('price');
  const vehicleMake = (params.get('vehicle_make') || '').slice(0, 60);
  const vehicleModel = (params.get('vehicle_model') || '').slice(0, 60);
  if (q.length > 120 || brands.length > 20 || brands.some(b => b.length > 80) || prices.length > 10 || prices.some(p => p.length > 20)) { res.status(400).json({ message: 'INVALID_SEARCH' }); return; }
  const { index } = await getPublicCatalog(req.scope);
  const page = Math.max(1, Math.min(1667, Math.floor(Number(params.get('page')) || 1)));
  const limit = Math.min(24, Math.max(1, Math.floor(Number(params.get('limit')) || 12)));
  res.setHeader('Cache-Control', 'no-store');
  res.json(index.search({ q, brand: brands, price: prices, category: (params.get('category') || '').slice(0, 80), sort: params.get('sort') || (q ? 'relevance' : 'name'), vehicle_make: vehicleMake, vehicle_model: vehicleModel, limit, offset: (page - 1) * limit }));
}
