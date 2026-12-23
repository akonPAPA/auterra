// Customer identity mirrored from Keycloak; the discount is server-owned and never accepted from a client.
import { model } from '@medusajs/framework/utils';
export const CustomerAccount = model.define('customer_account', {
  id: model.id().primaryKey(),
  /** Keycloak user id, used only for account lifecycle operations. */
  keycloak_user_id: model.text().unique(),
  /** sha256 of the Keycloak subject; this is the only value business records reference. */
  subject_hash: model.text().unique(),
  email: model.text().unique(),
  name: model.text(),
  company: model.text().default(''),
  phone: model.text().default(''),
  whatsapp: model.text().default(''),
  /** Percent taken off the public base price. Set only by a manager. */
  discount_percent: model.number().default(0),
  status: model.enum(['pending', 'active', 'blocked']).default('pending'),
  version: model.number().default(1),
  history: model.json<Record<string, unknown>[]>(),
});
