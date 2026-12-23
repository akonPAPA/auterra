// Register issued storefront sessions so a sealed cookie can be revoked before it expires.
// created_at/updated_at are implicit on every model, so this migration does not declare them.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261221120000 extends Migration {

  /** Create the session registry with the indexes used by validation and revocation. */
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "customer_session" ("id" text not null, "sid" text not null, "subject_hash" text not null, "last_seen_at" timestamptz not null, "revoked_at" timestamptz null, "revoked_reason" text not null default '', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "customer_session_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_session_sid_unique" ON "customer_session" ("sid") WHERE deleted_at IS NULL;`);
    // Validation reads one session by sid; listing a customer's sessions reads by subject.
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_session_subject_created_at" ON "customer_session" ("subject_hash", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_session_deleted_at" ON "customer_session" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  /** Remove only this migration's table. */
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "customer_session" cascade;`);
  }

}
