// Keep the manager queue bounded as request volume grows: newest-first pages and per-status filters.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261219100000 extends Migration {

  /** Index the list and filter paths used by the Admin queue without touching request rows. */
  override async up(): Promise<void> {
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_sales_request_created_at" ON "sales_request" ("created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_sales_request_status_created_at" ON "sales_request" ("status", "created_at" DESC) WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_sales_request_owner_created_at" ON "sales_request" ("owner_hash", "created_at" DESC) WHERE deleted_at IS NULL;`);
  }

  /** Remove only the indexes added by this migration. */
  override async down(): Promise<void> {
    this.addSql(`DROP INDEX IF EXISTS "IDX_sales_request_created_at";`);
    this.addSql(`DROP INDEX IF EXISTS "IDX_sales_request_status_created_at";`);
    this.addSql(`DROP INDEX IF EXISTS "IDX_sales_request_owner_created_at";`);
  }

}
