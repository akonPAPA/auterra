// Return a request only to the server-established owner or the signed-in customer who submitted it.
// A request number is not an access credential.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readSubjectHeader } from '../../../../lib/account-policy';
import { publicRequestView } from '../../../../lib/request-view';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Look up by request ID and session ownership, then project only owner-safe fields. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const owner = req.headers['x-auterra-owner'];
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  if (typeof owner !== 'string' && !subject) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  const requests = await service.listSalesRequests({ id: req.params.id });
  const record = requests[0];
  // Ownership is either the browser session that created it or the account that submitted it.
  const owned = record && ((typeof owner === 'string' && record.owner_hash === owner) || (subject && record.subject_hash === subject));
  if (!owned) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ request: publicRequestView(record) });
}
