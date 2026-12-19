// Medusa's admin authentication guards this operational request list.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { REQUEST_STATUSES, adminRequestView } from '../../../lib/request-view';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** List a bounded, optionally status-filtered page without exposing owner or idempotency hashes. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const requested = typeof req.query.status === 'string' ? req.query.status : '';
  if (requested && !(REQUEST_STATUSES as readonly string[]).includes(requested)) { res.status(400).json({ message: 'INVALID_STATUS' }); return; }
  const [requests, count] = await service.listAndCountSalesRequests(
    requested ? { status: requested } : {},
    { take: 50, skip: offset, order: { created_at: 'DESC' } },
  );
  res.setHeader('Cache-Control', 'no-store');
  res.json({ requests: requests.map(adminRequestView), count, offset, limit: 50 });
}
