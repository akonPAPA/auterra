// Manager decision on one review: publish or reject, versioned and audited in one statement.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { ContainerRegistrationKeys } from '@medusajs/framework/utils';
import { ModerationInput, adminReviewView } from '../../../../lib/review-policy';
import { SALES_REQUEST_MODULE } from '../../../../modules/sales-request';
import { moderateReview } from '../../../../modules/sales-request/atomic';
import type SalesRequestService from '../../../../modules/sales-request/service';

/** Apply one versioned decision; a stale version is a conflict, never a silent overwrite. */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const parsed = ModerationInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_DECISION', errors: parsed.error.flatten() }); return; }
  if (parsed.data.status === 'rejected' && parsed.data.note.length < 3) { res.status(400).json({ message: 'REJECTION_REASON_REQUIRED' }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [review] = await service.listProductReviews({ id: req.params.id }, { take: 1 });
  if (!review) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  if (review.status === parsed.data.status && review.moderation_note === parsed.data.note && review.version === parsed.data.version) {
    res.json({ review: adminReviewView(review) });
    return;
  }

  const updated = await moderateReview(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), {
    id: review.id,
    version: parsed.data.version,
    status: parsed.data.status,
    note: parsed.data.note,
    actor: req.auth_context.actor_id,
  });
  if (!updated) { res.status(409).json({ message: 'VERSION_CONFLICT' }); return; }
  res.json({ review: adminReviewView(updated) });
}
