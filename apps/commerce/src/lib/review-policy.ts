// Review rules shared by HTTP routes and tests: input limits, display name, rating summary and projections.
import { z } from 'zod';

/** New or edited reviews one customer may submit per rolling day. */
export const REVIEW_DAILY_LIMIT = 10;
export const REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000;
export const REVIEW_PAGE_SIZE = 20;

/** Strip control characters (keeping line breaks) and collapse runs of blank lines. */
export function cleanReviewText(value: string) {
  return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Links are the main spam vector in public reviews; they are refused before reaching moderation. */
export const LINK_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(ru|kz|com|net|org|info|xyz|shop|site|online)\b)/i;

const handle = z.string().trim().min(1).max(200).regex(/^[a-z0-9][a-z0-9-]*$/);

/** Customer input: which product, a star rating and the text. Author, status and purchase flag are server-owned. */
export const ReviewInput = z.object({
  product: handle,
  rating: z.number().int().min(1).max(5),
  text: z.string().max(4000).transform(cleanReviewText).pipe(z.string().min(10, 'Отзыв короче 10 символов').max(2000)
    .refine((value) => !LINK_PATTERN.test(value), 'Ссылки в отзывах не публикуются')),
}).strict();

/** Manager decision; the version guards against two managers moderating the same review. */
export const ModerationInput = z.object({
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300).default(''),
  version: z.number().int().min(1),
}).strict();

export const PublicProductHandle = handle;

/** "Иван Петров" -> "Иван П."; a single word stays as is; nothing usable -> "Покупатель". */
export function displayAuthor(name: unknown) {
  const words = typeof name === 'string' ? name.trim().split(/\s+/).filter(Boolean) : [];
  if (!words.length) return 'Покупатель';
  const first = words[0].slice(0, 40);
  const initial = words[1]?.[0];
  return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

/** Average to one decimal, count and a 5..1 star distribution, computed from approved ratings only. */
export function summarizeRatings(ratings: number[]) {
  const valid = ratings.filter((rating) => Number.isInteger(rating) && rating >= 1 && rating <= 5);
  const distribution = [5, 4, 3, 2, 1].map((stars) => ({ stars, count: valid.filter((rating) => rating === stars).length }));
  const average = valid.length ? Math.round((valid.reduce((sum, rating) => sum + rating, 0) / valid.length) * 10) / 10 : null;
  return { average, count: valid.length, distribution };
}

/** True when one more submission would exceed the daily limit; only the customer's own writes count, not moderation. */
export function isReviewRateLimited(records: { history?: unknown }[], now = Date.now()) {
  const since = now - REVIEW_WINDOW_MS;
  let writes = 0;
  for (const record of records) {
    for (const entry of Array.isArray(record.history) ? record.history : []) {
      const at = entry && typeof entry === 'object' ? new Date((entry as Record<string, any>).at).getTime() : NaN;
      if ((entry as Record<string, any>)?.actor === 'customer' && Number.isFinite(at) && at >= since) writes += 1;
    }
  }
  return writes >= REVIEW_DAILY_LIMIT;
}

/** True when any non-cancelled request of the author contains the product's variant. */
export function hasPurchased(requests: { status?: string; items?: unknown }[], variantId: string | null | undefined) {
  if (!variantId) return false;
  return requests.some((request) => request.status !== 'cancelled'
    && Array.isArray(request.items)
    && request.items.some((item) => item && typeof item === 'object' && (item as Record<string, unknown>).variant_id === variantId));
}

const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

/** Public projection: no subject hash, no moderation note, no history. */
export function publicReviewView(review: Record<string, any>) {
  return {
    id: String(review.id),
    author: String(review.author_name ?? '').slice(0, 60),
    rating: Number(review.rating),
    text: String(review.text ?? ''),
    verified_purchase: review.verified_purchase === true,
    created_at: iso(review.created_at),
  };
}

/** Author projection: adds status, the rejection reason and the product link. */
export function ownReviewView(review: Record<string, any>) {
  return {
    ...publicReviewView(review),
    status: review.status as 'pending' | 'approved' | 'rejected',
    moderation_note: review.status === 'rejected' ? String(review.moderation_note ?? '').slice(0, 300) : '',
    product: { handle: String(review.product_handle), title: String(review.product_title ?? '').slice(0, 200) },
    updated_at: iso(review.updated_at),
  };
}

/** Manager projection: everything needed to decide, still without the raw subject hash. */
export function adminReviewView(review: Record<string, any>) {
  return {
    ...ownReviewView(review),
    moderation_note: String(review.moderation_note ?? '').slice(0, 300),
    version: Number(review.version) || 1,
    history: Array.isArray(review.history) ? review.history.slice(-20) : [],
  };
}
