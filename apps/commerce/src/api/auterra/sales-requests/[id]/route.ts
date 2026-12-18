// Return a request only to the server-established owner; a request number is not an access credential.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Look up by both request ID and session ownership to avoid cross-customer reads. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const owner = req.headers['x-auterra-owner'];
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  if (typeof owner !== 'string') { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  const requests = await service.listSalesRequests({ id: req.params.id, owner_hash: owner });
  if (!requests.length) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  const r = requests[0];
  res.json({ request: { id: r.id, status: r.status, items: r.items, created_at: r.created_at } });
}
