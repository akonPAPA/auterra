// Manager moderation queue for product reviews.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { adminReviewView } from '../../../lib/review-policy';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

const STATUSES = ['pending', 'approved', 'rejected'] as const;

/** List a bounded page per status, with per-status counts for the queue tabs. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const requested = typeof req.query.status === 'string' ? req.query.status : 'pending';
  if (!STATUSES.includes(requested as (typeof STATUSES)[number])) { res.status(400).json({ message: 'INVALID_STATUS' }); return; }
  const offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [reviews, count] = await service.listAndCountProductReviews(
    { status: requested },
    { take: 50, skip: offset, order: { created_at: requested === 'pending' ? 'ASC' : 'DESC' } },
  );
  const totals = Object.fromEntries(await Promise.all(STATUSES.map(async (status) => {
    const [, total] = await service.listAndCountProductReviews({ status }, { select: ['id'], take: 1 });
    return [status, total] as const;
  })));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ reviews: reviews.map(adminReviewView), count, offset, limit: 50, totals });
}
