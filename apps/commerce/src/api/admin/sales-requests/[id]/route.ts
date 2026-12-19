// Versioned status updates keep manager actions auditable and prevent silent overwrites.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { validateTransition } from '../../../../lib/request-policy';
import { adminRequestView } from '../../../../lib/request-view';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';
import { ContainerRegistrationKeys } from '@medusajs/framework/utils';
import { transitionRequest } from '../../../../modules/sales-request/atomic';

/** Apply a valid transition only if the request version still matches the manager's view. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const input = z.object({ status: z.enum(['in_review', 'awaiting_customer', 'cancelled']), version: z.number().int().positive() }).strict().safeParse(req.body);
  if (!input.success) { res.status(400).json({ message: 'INVALID_REQUEST' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const current = await service.listSalesRequests({ id: req.params.id });
  if (!current.length) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  try { validateTransition(current[0], input.data.status, input.data.version); }
  catch (error) { res.status(409).json({ message: (error as Error).message }); return; }
  const updated = await transitionRequest(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), { id: current[0].id, version: input.data.version, from: current[0].status, to: input.data.status, actor: req.auth_context.actor_id });
  if (!updated) { res.status(409).json({ message: 'VERSION_CONFLICT' }); return; }
  res.json({ request: adminRequestView(updated) });
}
