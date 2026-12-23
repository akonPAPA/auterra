// A server-side record of issued storefront sessions, so a sealed cookie can be revoked before it expires.
// The cookie alone is never sufficient authority once a session is registered here.
import { model } from '@medusajs/framework/utils';
export const CustomerSession = model.define('customer_session', {
  id: model.id().primaryKey(),
  /** Session identifier carried inside the sealed cookie. */
  sid: model.text().unique(),
  /** Owner of the session; revocation and listing are always scoped by this value. */
  subject_hash: model.text(),
  /** When the session was last confirmed active; drives the "last activity" display. */
  last_seen_at: model.dateTime(),
  /** Null while active; set when the session is logged out or revoked. */
  revoked_at: model.dateTime().nullable(),
  revoked_reason: model.text().default(''),
  /** Coarse device label derived from the User-Agent at registration, e.g. "Chrome · Windows". */
  device_label: model.text().default(''),
  /** Salted hash of the client address, used to detect an implausible burst of new sessions. */
  client_fingerprint: model.text().default(''),
});
