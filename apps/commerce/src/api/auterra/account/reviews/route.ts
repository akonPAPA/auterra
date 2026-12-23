// The signed-in customer's own reviews in every status, including the manager's rejection reason.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { readSubjectHeader } from '../../../../lib/account-policy';
import { ownReviewView } from '../../../../lib/review-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** List a bounded page scoped strictly by the trusted subject header. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const reviews = await service.listProductReviews({ subject_hash: subject }, { take: 50, order: { created_at: 'DESC' } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ reviews: reviews.map(ownReviewView) });
}
