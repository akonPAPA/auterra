// List the signed-in customer's own requests, bounded and newest first.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readSubjectHeader } from '../../../../lib/account-policy';
import { publicRequestView } from '../../../../lib/request-view';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Scope the query by subject hash so a customer can never enumerate another customer's requests. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [requests, count] = await service.listAndCountSalesRequests(
    { subject_hash: subject },
    { take: 20, skip: offset, order: { created_at: 'DESC' } },
  );
  res.setHeader('Cache-Control', 'no-store');
  res.json({ requests: requests.map(publicRequestView), count, offset, limit: 20 });
}
