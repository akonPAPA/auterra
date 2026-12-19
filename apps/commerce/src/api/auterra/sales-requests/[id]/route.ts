// Return a request only to the server-established owner; a request number is not an access credential.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { publicRequestView } from '../../../../lib/request-view';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Look up by both request ID and session ownership, then project only owner-safe fields. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const owner = req.headers['x-auterra-owner'];
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  if (typeof owner !== 'string') { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  const requests = await service.listSalesRequests({ id: req.params.id, owner_hash: owner });
  if (!requests.length) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ request: publicRequestView(requests[0]) });
}
