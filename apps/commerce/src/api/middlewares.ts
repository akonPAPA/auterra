// Protect private BFF routes and keep all production order completion disabled until ERP/payment acceptance.
import { timingSafeEqual } from 'node:crypto';
import { defineMiddlewares, MedusaRequest, MedusaResponse, MedusaNextFunction } from '@medusajs/framework/http';

/** Require the server-only gateway secret before any AUTERRA commerce endpoint. */
function gateway(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const expected = process.env.GATEWAY_SECRET;
  const supplied = req.headers['x-auterra-gateway'];
  if (!expected || typeof supplied !== 'string' || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    res.status(401).json({ message: 'Gateway authentication required' }); return;
  }
  next();
}

/** Explicitly block checkout completion; quote submission never reserves stock or marks a payment paid. */
function noCheckout(_req: MedusaRequest, res: MedusaResponse) {
  res.status(409).json({ message: 'CHECKOUT_NOT_ENABLED', detail: 'ERP reservation and payment acceptance are not configured.' });
}
export default defineMiddlewares({ routes: [
  { matcher: '/auterra/*', middlewares: [gateway] },
  { matcher: '/store/carts/:id/complete', method: ['POST'], middlewares: [noCheckout] },
  { matcher: '/admin/catalog-imports', method: ['POST'], bodyParser: { sizeLimit: '3mb' } },
  // A fitment request may carry a voice note of up to 2 MB, base64-encoded inside the JSON body.
  { matcher: '/auterra/fitment-requests', method: ['POST'], bodyParser: { sizeLimit: '3mb' } },
] });
