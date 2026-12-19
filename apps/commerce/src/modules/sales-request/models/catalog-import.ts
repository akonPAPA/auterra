// Persist the exact previewed rows so confirmation cannot silently import a different client payload.
import { model } from '@medusajs/framework/utils';
export const CatalogImport = model.define('catalog_import', {
  id: model.id().primaryKey(), actor_id: model.text(),
  status: model.enum(['preview', 'running', 'committed', 'failed']).default('preview'),
  rows: model.json<Record<string, unknown>[]>(),
  errors: model.json<Record<string, unknown>[]>(),
  result: model.json().nullable(),
});
