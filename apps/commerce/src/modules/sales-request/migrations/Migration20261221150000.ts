// Add device labels and a coarse client fingerprint to the session registry.
// The fingerprint is a salted hash of the address, never the address itself.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261221150000 extends Migration {

  /** Add the two nullable-by-default columns without touching existing rows' authority. */
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "customer_session" add column if not exists "device_label" text not null default '';`);
    this.addSql(`alter table if exists "customer_session" add column if not exists "client_fingerprint" text not null default '';`);
    // Rate limiting reads recent sessions for one customer, newest first.
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_session_subject_revoked_created" ON "customer_session" ("subject_hash", "revoked_at", "created_at" DESC) WHERE deleted_at IS NULL;`);
  }

  /** Remove only the columns and index added here. */
  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_customer_session_subject_revoked_created";`);
    this.addSql(`alter table if exists "customer_session" drop column if exists "client_fingerprint";`);
    this.addSql(`alter table if exists "customer_session" drop column if exists "device_label";`);
  }

}
