// Product reviews with one live review per customer and product.
// created_at/updated_at are implicit on every model, so this migration does not declare them in the model.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261222100000 extends Migration {

  /** Create the review table with the indexes used by the product page, the cabinet and moderation. */
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "product_review" ("id" text not null, "product_id" text not null, "product_handle" text not null, "product_title" text not null, "subject_hash" text not null, "author_name" text not null, "rating" integer not null, "text" text not null, "status" text check ("status" in ('pending', 'approved', 'rejected')) not null default 'pending', "moderation_note" text not null default '', "verified_purchase" boolean not null default false, "version" integer not null default 1, "history" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "product_review_pkey" primary key ("id"), constraint "product_review_rating_check" check ("rating" between 1 and 5));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_product_review_subject_product_unique" ON "product_review" ("subject_hash", "product_id") WHERE deleted_at IS NULL;`);
    // The product page reads approved reviews newest first; moderation reads by status.
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_product_review_product_status_created" ON "product_review" ("product_id", "status", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_product_review_status_created" ON "product_review" ("status", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_product_review_subject_created" ON "product_review" ("subject_hash", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_product_review_deleted_at" ON "product_review" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  /** Remove only this migration's table. */
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "product_review" cascade;`);
  }

}
