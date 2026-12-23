// A quote request snapshots server-owned product data without creating an order or stock reservation.
import { model } from '@medusajs/framework/utils';
export const SalesRequest = model.define('sales_request', {
  id: model.id().primaryKey(),
  owner_hash: model.text(),
  /** Present when a signed-in customer submitted the request; null for guest requests. */
  subject_hash: model.text().nullable(),
  idempotency_key: model.text().unique(),
  input_hash: model.text(),
  status: model.enum(['submitted', 'in_review', 'awaiting_customer', 'converted', 'cancelled']).default('submitted'),
  version: model.number().default(1),
  /** Discount that applied when the request was submitted; kept as a historical snapshot. */
  discount_percent: model.number().default(0),
  customer: model.json(),
  items: model.json<Record<string, unknown>[]>(),
  history: model.json<Record<string, unknown>[]>(),
});
