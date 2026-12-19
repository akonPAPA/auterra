// A quote request snapshots server-owned product data without creating an order or stock reservation.
import { model } from '@medusajs/framework/utils';
export const SalesRequest = model.define('sales_request', {
  id: model.id().primaryKey(),
  owner_hash: model.text(),
  idempotency_key: model.text().unique(),
  input_hash: model.text(),
  status: model.enum(['submitted', 'in_review', 'awaiting_customer', 'converted', 'cancelled']).default('submitted'),
  version: model.number().default(1),
  customer: model.json(),
  items: model.json<Record<string, unknown>[]>(),
  history: model.json<Record<string, unknown>[]>(),
});
