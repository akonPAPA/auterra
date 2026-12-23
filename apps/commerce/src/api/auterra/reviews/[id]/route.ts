// Author-only removal of a review. Another customer's review id behaves exactly like a missing one.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readSubjectHeader } from '../../../../lib/account-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Soft-delete the caller's own review so the product summary drops it immediately. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const id = String(req.params.id ?? '');
  if (!/^[A-Za-z0-9_]{6,64}$/.test(id)) { res.status(404).json({ message: 'NOT_FOUND' }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [review] = await service.listProductReviews({ id, subject_hash: subject }, { select: ['id'], take: 1 });
  if (!review) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  await service.softDeleteProductReviews(review.id);
  res.status(204).end();
}
