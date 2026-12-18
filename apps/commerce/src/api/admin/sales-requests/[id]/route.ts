// Versioned status updates keep manager actions auditable and prevent silent overwrites.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { validateTransition } from '../../../../lib/request-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Apply a valid transition only if the request version still matches the manager's view. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const input = z.object({ status: z.enum(['in_review', 'awaiting_customer', 'cancelled']), version: z.number().int().positive() }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'INVALID_REQUEST' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const current = await service.retrieveSalesRequest(req.params.id);
  try { validateTransition(current, input.data.status, input.data.version); }
  catch (error) { res.status(409).json({ message: (error as Error).message }); return; }
  const history = Array.isArray(current.history) ? current.history : [];
  const updated = await service.updateSalesRequests({ selector: { id: current.id, version: input.data.version }, data: { status: input.data.status, version: current.version + 1, history: [...history, { status: input.data.status, at: new Date().toISOString(), actor: req.auth_context.actor_id }] } });
  if (!updated.length) { res.status(409).json({ message: 'VERSION_CONFLICT' }); return; }
  res.json({ request: updated[0] });
}
