// Preview a catalog file under authenticated Medusa Admin access before any products are changed.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { parseCatalog } from '../../../lib/catalog-import';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Store a bounded parsed preview and return actionable row errors to the manager. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const input = z.object({ filename: z.string().max(200), content: z.string().max(2800000) }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'INVALID_FILE' }); return; }
  try {
    const parsed = await parseCatalog(input.data.filename, Buffer.from(input.data.content, 'base64'));
    const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
    const preview = await service.createCatalogImports({ actor_id: req.auth_context.actor_id, rows: parsed.rows, errors: parsed.errors });
    res.json({ preview: { id: preview.id, status: preview.status, rows: parsed.rows, errors: parsed.errors } });
  } catch (error) { res.status(400).json({ message: (error as Error).message }); }
}
