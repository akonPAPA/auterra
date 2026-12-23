// List the signed-in customer's own active sessions so they can see and end them.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readSubjectHeader } from '../../../../../lib/account-policy';
import { isSessionActive, publicSessionView } from '../../../../../lib/session-policy';
import { SALES_REQUEST_MODULE } from '../../../../../modules/sales-request';
import type SalesRequestService from '../../../../../modules/sales-request/service';

/** Return only this customer's sessions; a raw sid is never echoed beyond a short display handle. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const records = await service.listCustomerSessions({ subject_hash: subject }, { order: { created_at: 'DESC' }, take: 50 });
  const current = typeof req.query.sid === 'string' ? req.query.sid : undefined;

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    sessions: records.filter((record: any) => isSessionActive(record)).map((record: any) => publicSessionView(record, current)),
  });
}
