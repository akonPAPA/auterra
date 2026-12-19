// Store validated import previews and execution outcomes so confirmation uses the exact reviewed rows.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261218141057 extends Migration {

  /** Create persistent import jobs with actor ownership and explicit execution states. */
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "catalog_import" ("id" text not null, "actor_id" text not null, "status" text check ("status" in ('preview', 'running', 'committed', 'failed')) not null default 'preview', "rows" jsonb not null, "errors" jsonb not null, "result" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "catalog_import_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_catalog_import_deleted_at" ON "catalog_import" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  /** Remove import jobs when explicitly rolling back the migration. */
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "catalog_import" cascade;`);
  }

}
