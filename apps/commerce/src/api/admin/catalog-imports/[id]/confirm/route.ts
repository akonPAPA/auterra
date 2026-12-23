// Commit the exact previewed catalog through Medusa workflows, retaining progress for safe retries.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { createProductsWorkflow, updateProductsWorkflow, updateProductVariantsWorkflow } from '@medusajs/medusa/core-flows';
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils';
import { createHash } from 'node:crypto';
import { SALES_REQUEST_MODULE } from '../../../../../modules/sales-request';
import type SalesRequestService from '../../../../../modules/sales-request/service';
import type { ImportRow } from '../../../../../lib/catalog-import';
import { normalizeArticle } from '../../../../../lib/request-policy';
import { claimImport } from '../../../../../modules/sales-request/atomic';
import { invalidatePublicCatalog } from '../../../../../lib/public-catalog';

/** Upsert by normalized brand/article, never by a spreadsheet row position or a mutable title. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const preview = await service.retrieveCatalogImport(req.params.id);
  if (preview.actor_id !== req.auth_context.actor_id) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  if (preview.status === 'committed') { res.json({ result: preview.result }); return; }
  if (preview.errors.length) { res.status(409).json({ message: 'Исправьте все ошибки и загрузите файл заново' }); return; }
  // Conditional claim prevents simultaneous confirmations; failed attempts can be resumed via a new confirmation.
  const claimed = await claimImport(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), preview.id, preview.status);
  if (!claimed) { res.status(409).json({ message: 'Импорт уже выполняется' }); return; }
  const productService = req.scope.resolve(Modules.PRODUCT);
  const [channel] = await req.scope.resolve(Modules.SALES_CHANNEL).listSalesChannels({ name: 'AUTERRA' });
  let processed = 0;
  try {
    const { data: known } = await req.scope.resolve('query').graph({ entity: 'product', fields: ['id', 'handle', 'metadata', 'variants.id', 'variants.sku'] });
    const byIdentity = new Map(known.map((p: any) => [`${normalizeArticle(String(p.metadata?.brand || ''))}:${normalizeArticle(String(p.metadata?.public_article || p.variants?.[0]?.sku || ''))}`, p]));
    for (const r of preview.rows as ImportRow[]) {
      const identity = createHash('sha256').update(`${normalizeArticle(r.brand)}:${r.normalized_article}`).digest('hex').slice(0, 32);
      const handle = `part-${identity}`;
      const existing: any = byIdentity.get(`${normalizeArticle(r.brand)}:${r.normalized_article}`);
      const [category] = await productService.listProductCategories({ handle: r.category });
      const metadata = { brand: r.brand, demo: false, request_only: true, public_article: r.article, public_price: r.price, normalized_article: r.normalized_article, search_aliases: r.aliases || [], vehicle_makes: r.vehicle_makes || [], vehicle_models: r.vehicle_models || [], source: 'catalog_import', import_id: preview.id };
      if (existing) {
        await updateProductsWorkflow(req.scope).run({ input: { selector: { id: existing.id }, update: { title: r.title, thumbnail: r.image_url, metadata, category_ids: [category.id] } } });
        await updateProductVariantsWorkflow(req.scope).run({ input: { product_variants: [{ id: existing.variants[0].id, prices: [{ currency_code: 'kzt', amount: r.price || 0 }] }] } });
      } else {
        await createProductsWorkflow(req.scope).run({ input: { products: [{ title: r.title, handle, status: 'published', thumbnail: r.image_url || undefined, metadata, category_ids: [category.id], sales_channels: [{ id: channel.id }], options: [{ title: 'Вариант', values: ['Стандарт'] }], variants: [{ title: 'Стандарт', sku: `${r.brand}:${r.article}`, manage_inventory: false, options: { 'Вариант': 'Стандарт' }, prices: [{ currency_code: 'kzt', amount: r.price || 0 }] }] }] } });
      }
      processed++;
    }
    const result = { processed };
    await service.updateCatalogImports({ id: preview.id, status: 'committed', result });
    invalidatePublicCatalog();
    res.json({ result });
  } catch (error) {
    invalidatePublicCatalog();
    await service.updateCatalogImports({ id: preview.id, status: 'failed', result: { processed } });
    throw error;
  }
}
