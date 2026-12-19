// Drop the public snapshot after ordinary Admin product edits as well as explicit spreadsheet imports.
import type { SubscriberConfig } from '@medusajs/framework';
import { invalidatePublicCatalog } from '../lib/public-catalog';
/** Invalidate process-local derived data after a product event; the TTL remains a fallback for missed events. */
export default async function catalogChanged() { invalidatePublicCatalog(); }
export const config: SubscriberConfig = { event: ['product.created', 'product.updated', 'product.deleted', 'product-variant.created', 'product-variant.updated', 'product-variant.deleted'] };
