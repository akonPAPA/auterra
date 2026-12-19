// Persist request snapshots and enforce idempotency independently of application process restarts.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261218140315 extends Migration {

  /** Create the request table and its active-row indexes. */
  override async up(): Promise<void> {
    this.addSql(`alter table if exists "sales_request" drop constraint if exists "sales_request_idempotency_key_unique";`);
    this.addSql(`create table if not exists "sales_request" ("id" text not null, "owner_hash" text not null, "idempotency_key" text not null, "input_hash" text not null, "status" text check ("status" in ('submitted', 'in_review', 'awaiting_customer', 'converted', 'cancelled')) not null default 'submitted', "version" integer not null default 1, "customer" jsonb not null, "items" jsonb not null, "history" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "sales_request_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_sales_request_idempotency_key_unique" ON "sales_request" ("idempotency_key") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_sales_request_deleted_at" ON "sales_request" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  /** Remove this module's request table when explicitly rolling back the migration. */
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "sales_request" cascade;`);
  }

}
