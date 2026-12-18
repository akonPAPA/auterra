// Pure request validation and state policy are shared by the HTTP routes and regression tests.
import { createHash } from 'node:crypto';
import { z } from 'zod';
export const RequestInput = z.object({
  cart_id: z.string().min(5).max(100),
  idempotency_key: z.string().uuid(),
  customer: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().regex(/^\+?[0-9 ()-]{10,25}$/, 'Укажите корректный телефон'),
    city: z.string().trim().min(2).max(100),
    delivery: z.enum(['pickup', 'delivery']),
    comment: z.string().trim().max(1000).default(''),
    consent: z.literal(true),
  }).strict(),
}).strict();
export const transitions: Record<string, string[]> = {
  submitted: ['in_review', 'cancelled'],
  in_review: ['awaiting_customer', 'cancelled'],
  awaiting_customer: ['in_review', 'cancelled'],
  converted: [], cancelled: [],
};

/** Normalize article identifiers consistently for import and customer search. */
export function normalizeArticle(value: string) { return value.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, ''); }

/** Bind idempotency to the owner and submitted data rather than trusting a browser-supplied result. */
export function fingerprint(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

/** Reject transitions that require a real order conversion or conflict with the current version. */
export function validateTransition(current: { status: string; version: number }, status: string, version: number) {
  if (current.version !== version) throw new Error('VERSION_CONFLICT');
  if (!transitions[current.status]?.includes(status)) throw new Error('INVALID_TRANSITION');
}
