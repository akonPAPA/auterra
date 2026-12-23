// Private voice notes for fitment requests. Audio stays out of the request JSON so list queries never load it.
import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261223100000 extends Migration {

  /** One bounded recording per request; the container type is decided by the server from the bytes. */
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "request_voice_note" ("id" text not null, "sales_request_id" text not null, "mime" text not null, "duration_ms" integer not null, "size_bytes" integer not null, "data" bytea not null, "created_at" timestamptz not null default now(), constraint "request_voice_note_pkey" primary key ("id"), constraint "request_voice_note_request_unique" unique ("sales_request_id"), constraint "request_voice_note_request_fk" foreign key ("sales_request_id") references "sales_request" ("id") on delete cascade, constraint "request_voice_note_mime_check" check ("mime" in ('audio/webm', 'audio/ogg', 'audio/mp4')), constraint "request_voice_note_duration_check" check ("duration_ms" between 500 and 120000), constraint "request_voice_note_size_check" check ("size_bytes" between 1 and 2097152 and octet_length("data") = "size_bytes"));`);
  }

  /** Remove only this migration's table. */
  override async down(): Promise<void> {
    this.addSql(`drop table if exists "request_voice_note" cascade;`);
  }

}
