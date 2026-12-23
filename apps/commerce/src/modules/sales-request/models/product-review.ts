// Customer product review. Only signed-in customers write one; only a manager publishes it.
import { model } from '@medusajs/framework/utils';
export const ProductReview = model.define('product_review', {
  id: model.id().primaryKey(),
  /** Medusa product id resolved by the server from the public handle. */
  product_id: model.text(),
  product_handle: model.text(),
  /** Title at the time of writing, so the cabinet and moderation queue stay readable if the product changes. */
  product_title: model.text(),
  /** Author; one live review per customer and product. */
  subject_hash: model.text(),
  /** Display name derived by the server from the account ("Иван П."), never accepted from the client. */
  author_name: model.text(),
  rating: model.number(),
  text: model.text(),
  status: model.enum(['pending', 'approved', 'rejected']).default('pending'),
  /** Manager's reason, shown to the author when a review is rejected. */
  moderation_note: model.text().default(''),
  /** True when the author has a sales request containing this product. */
  verified_purchase: model.boolean().default(false),
  version: model.number().default(1),
  history: model.json<Record<string, unknown>[]>(),
});
