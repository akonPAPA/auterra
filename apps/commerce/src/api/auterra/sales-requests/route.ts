// Snapshot a server-side Medusa cart into an owner-bound, durable quote request with replay protection.
// The customer's discount is resolved from the verified subject, never from request JSON.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { RequestInput, fingerprint, quoteVersion } from '../../../lib/request-policy';
import { clampDiscount, effectivePrice, readSubjectHeader } from '../../../lib/account-policy';
import { getPublicCatalog } from '../../../lib/public-catalog';
import { refreshCartItemsWorkflow } from '@medusajs/medusa/core-flows';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';

/** Resolve the discount for this caller: zero for guests, the stored account value for verified customers. */
async function resolveDiscount(service: SalesRequestService, subject: string | null) {
  if (!subject) return 0;
  const [account] = await service.listCustomerAccounts({ subject_hash: subject });
  if (!account || account.status === 'blocked') return 0;
  return clampDiscount(account.discount_percent);
}

/** Create one immutable request per idempotency key; repeat calls cannot change the original submission. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = RequestInput.safeParse(req.body);
  const owner = req.headers['x-auterra-owner'];
  if (!parsed.success || typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) { res.status(400).json({ message: 'INVALID_REQUEST', errors: parsed.success ? undefined : parsed.error.flatten() }); return; }
  const input = parsed.data;
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const key = fingerprint([owner, input.idempotency_key]);
  const hash = fingerprint(input);
  const existing = await service.listSalesRequests({ idempotency_key: key });
  if (existing.length) {
    if (existing[0].input_hash !== hash) { res.status(409).json({ message: 'IDEMPOTENCY_CONFLICT' }); return; }
    res.json({ request: { id: existing[0].id, status: existing[0].status } }); return;
  }
  const query = req.scope.resolve('query');
  const { data: carts } = await query.graph({ entity: 'cart', fields: ['id', 'metadata', 'items.id', 'items.title', 'items.variant_id', 'items.quantity', 'items.unit_price'], filters: { id: input.cart_id } });
  let cart = carts[0];
  if (!cart || cart.metadata?.owner_hash !== owner) { res.status(404).json({ message: 'CART_NOT_FOUND' }); return; }
  if (!cart.items?.length || cart.items.length > 100) { res.status(400).json({ message: 'EMPTY_OR_OVERSIZED_CART' }); return; }
  await refreshCartItemsWorkflow(req.scope).run({ input: { cart_id: cart.id, force_refresh: true } });
  const { data: fresh } = await query.graph({ entity: 'cart', fields: ['id', 'items.title', 'items.variant_id', 'items.quantity', 'items.unit_price'], filters: { id: cart.id } });
  cart = fresh[0];
  if (quoteVersion(cart.items as any[]) !== input.quote_version) { res.status(409).json({ message: 'PRICE_CHANGED' }); return; }
  const subject = readSubjectHeader(req.headers['x-auterra-subject']);
  const discountPercent = await resolveDiscount(service, subject);
  const { products } = await getPublicCatalog(req.scope);
  const byVariant = new Map(products.map((product) => [product.variant_id, product]));
  const items = cart.items.map((item: any) => {
    const product = byVariant.get(item.variant_id);
    const quoted = Number(item.unit_price) > 0 ? Number(item.unit_price) : null;
    return {
      variant_id: item.variant_id,
      title: product?.title || item.title,
      article: product?.article || '',
      brand: product?.brand || '',
      model: product?.model || '',
      quantity: item.quantity,
      quoted_unit_price: quoted,
      effective_unit_price: effectivePrice(quoted, discountPercent),
      price_confirmed: false,
    };
  });
  try {
    const record = await service.createSalesRequests({ owner_hash: owner, subject_hash: subject, idempotency_key: key, input_hash: hash, discount_percent: discountPercent, customer: input.customer, items, history: [{ status: 'submitted', at: new Date().toISOString(), actor: 'customer' }] });
    res.status(201).json({ request: { id: record.id, status: record.status } });
  } catch (error) {
    // A simultaneous replay may lose the unique-index race; return only the matching committed request.
    const replay = await service.listSalesRequests({ idempotency_key: key });
    if (replay[0]?.input_hash === hash) { res.json({ request: { id: replay[0].id, status: replay[0].status } }); return; }
    throw error;
  }
}
