// Medusa's admin authentication guards this operational request list.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** List a bounded page of requests for authenticated store managers. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [requests, count] = await service.listAndCountSalesRequests({}, { take: 50, skip: offset, order: { created_at: 'DESC' } });
  res.json({ requests, count, offset, limit: 50 });
}
