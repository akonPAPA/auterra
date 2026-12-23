// Persist customer accounts and the discount snapshot taken when a request is submitted.
// Historical requests keep the discount that applied at submission time even if the account changes later.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261220100000 extends Migration {

  /** Create the account table and add the customer snapshot columns to existing requests. */
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "customer_account" ("id" text not null, "keycloak_user_id" text not null, "subject_hash" text not null, "email" text not null, "name" text not null, "company" text not null default '', "phone" text not null default '', "whatsapp" text not null default '', "discount_percent" integer not null default 0, "status" text check ("status" in ('pending', 'active', 'blocked')) not null default 'pending', "version" integer not null default 1, "history" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "customer_account_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_account_subject_hash_unique" ON "customer_account" ("subject_hash") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_account_keycloak_user_id_unique" ON "customer_account" ("keycloak_user_id") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_account_email_unique" ON "customer_account" ("email") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_account_status_created_at" ON "customer_account" ("status", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_customer_account_deleted_at" ON "customer_account" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`alter table if exists "sales_request" add column if not exists "subject_hash" text null;`);
    this.addSql(`alter table if exists "sales_request" add column if not exists "discount_percent" integer not null default 0;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_sales_request_subject_created_at" ON "sales_request" ("subject_hash", "created_at" DESC) WHERE deleted_at IS NULL;`);
  }

  /** Remove only this migration's table, columns and indexes. */
  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_sales_request_subject_created_at";`);
    this.addSql(`alter table if exists "sales_request" drop column if exists "discount_percent";`);
    this.addSql(`alter table if exists "sales_request" drop column if exists "subject_hash";`);
    this.addSql(`drop table if exists "customer_account" cascade;`);
  }

}
