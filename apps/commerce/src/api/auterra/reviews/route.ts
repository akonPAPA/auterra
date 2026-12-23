// Product reviews: anyone reads approved ones; a signed-in customer writes one review per product.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { ContainerRegistrationKeys } from '@medusajs/framework/utils';
import { readSubjectHeader } from '../../../lib/account-policy';
import { getPublicCatalog } from '../../../lib/public-catalog';
import {
  PublicProductHandle, REVIEW_PAGE_SIZE, ReviewInput, displayAuthor, hasPurchased, isReviewRateLimited,
  ownReviewView, publicReviewView, summarizeRatings,
} from '../../../lib/review-policy';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import { editReview } from '../../../modules/sales-request/atomic';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Resolve a published product by its public handle; unpublished or unknown products cannot be reviewed. */
async function findProduct(req: MedusaRequest, handle: string) {
  const { products } = await getPublicCatalog(req.scope);
  return products.find((product) => product.handle === handle) ?? null;
}

/** Approved reviews and the rating summary for one product, plus the caller's own review when signed in. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = PublicProductHandle.safeParse(req.query.product);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_PRODUCT' }); return; }
  const product = await findProduct(req, parsed.data);
  if (!product) { res.status(404).json({ message: 'PRODUCT_NOT_FOUND' }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const offset = Math.min(10000, Math.max(0, Math.floor(Number(req.query.offset) || 0)));
  const [reviews, count] = await service.listAndCountProductReviews(
    { product_id: product.id, status: 'approved' },
    { take: REVIEW_PAGE_SIZE, skip: offset, order: { created_at: 'DESC' } },
  );
  const ratings = await service.listProductReviews({ product_id: product.id, status: 'approved' }, { select: ['rating'], take: 10000 });
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  const [own] = subject ? await service.listProductReviews({ product_id: product.id, subject_hash: subject }, { take: 1 }) : [];

  res.setHeader('Cache-Control', subject ? 'private, no-store' : 'public, max-age=30');
  res.json({
    summary: summarizeRatings(ratings.map((review) => Number(review.rating))),
    reviews: reviews.map(publicReviewView),
    count,
    offset,
    limit: REVIEW_PAGE_SIZE,
    own: own ? ownReviewView(own) : null,
  });
}

/** Create or replace the caller's review; any edit goes back to moderation. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  if (!subject) { res.status(401).json({ message: 'AUTH_REQUIRED' }); return; }
  const parsed = ReviewInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ message: 'INVALID_REVIEW', errors: parsed.error.flatten() }); return; }

  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const [account] = await service.listCustomerAccounts({ subject_hash: subject });
  if (!account) { res.status(404).json({ message: 'ACCOUNT_NOT_FOUND' }); return; }
  if (account.status === 'blocked') { res.status(403).json({ message: 'ACCOUNT_BLOCKED' }); return; }

  const product = await findProduct(req, parsed.data.product);
  if (!product) { res.status(404).json({ message: 'PRODUCT_NOT_FOUND' }); return; }

  const mine = await service.listProductReviews({ subject_hash: subject }, { select: ['id', 'product_id', 'history', 'version'], take: 200, order: { updated_at: 'DESC' } });
  if (isReviewRateLimited(mine)) { res.status(429).json({ message: 'REVIEW_RATE_LIMITED' }); return; }

  const requests = await service.listSalesRequests({ subject_hash: subject }, { select: ['status', 'items'], take: 200, order: { created_at: 'DESC' } });
  const author = displayAuthor(account.name);
  const title = product.title.slice(0, 200);
  const verified = hasPurchased(requests, product.variant_id);
  const existing = mine.find((review) => review.product_id === product.id);

  try {
    if (existing) {
      const updated = await editReview(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), {
        id: existing.id, subject, rating: parsed.data.rating, text: parsed.data.text, author, title, verified,
      });
      if (!updated) { res.status(409).json({ message: 'REVIEW_CONFLICT' }); return; }
      res.json({ review: ownReviewView(updated) });
      return;
    }
    const created = await service.createProductReviews({
      product_id: product.id,
      product_handle: product.handle,
      product_title: title,
      subject_hash: subject,
      author_name: author,
      rating: parsed.data.rating,
      text: parsed.data.text,
      verified_purchase: verified,
      history: [{ at: new Date().toISOString(), actor: 'customer', action: 'created' }],
    });
    res.status(201).json({ review: ownReviewView(created) });
  } catch (error) {
    // Two parallel first submissions race on the unique (subject, product) index. Decide by state, not by the
    // driver's error text, and never echo that text: it names the internal subject hash.
    const [winner] = await service.listProductReviews({ subject_hash: subject, product_id: product.id }, { select: ['id'], take: 1 });
    if (winner) { res.status(409).json({ message: 'REVIEW_CONFLICT' }); return; }
    throw error;
  }
}
