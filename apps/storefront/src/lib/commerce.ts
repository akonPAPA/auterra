// Server-only commerce client: protect service credentials and session ownership at the BFF boundary.
import 'server-only';
import { cookies, headers } from 'next/headers';
import { createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { cache } from 'react';
import { accountHeaders, readSession, readVerifiedSession } from './auth';
import { discountView, effectivePrice } from './pricing';
const url = process.env.COMMERCE_URL || 'http://127.0.0.1:9000';

/** Sign an opaque cookie so a client cannot choose another cart or owner. */
function sign(value: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('Session secret is not configured');
  return `${value}.${createHmac('sha256', secret).update(value).digest('hex')}`;
}

/** Reject malformed or modified session cookies without revealing a verification oracle. */
function verify(value?: string) {
  if (!value || value.length > 250) return null;
  const split = value.lastIndexOf('.');
  if (split < 1) return null;
  const raw = value.slice(0, split);
  const expected = sign(raw);
  return expected.length === value.length && timingSafeEqual(Buffer.from(value), Buffer.from(expected)) ? raw : null;
}

/** Read an existing owner, or issue one only from a route handler that can set cookies. */
export async function session(create = false) {
  const jar = await cookies();
  let nonce = verify(jar.get('auterra_session')?.value);
  if (!nonce && create) {
    nonce = randomBytes(24).toString('hex');
    jar.set('auterra_session', sign(nonce), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 30 });
  }
  return nonce ? createHash('sha256').update(nonce).digest('hex') : null;
}

/** Read or update the signed cart capability; it is never accepted from request JSON. */
export async function cartCookie(id?: string) {
  const jar = await cookies();
  if (id !== undefined) jar.set('auterra_cart', sign(id), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 30 });
  return verify(jar.get('auterra_cart')?.value);
}

/** Forward an allowlisted server request and preserve meaningful upstream failures. */
export async function commerce(path: string, options: RequestInit = {}, owner?: string | null) {
  const secret = process.env.GATEWAY_SECRET;
  if (!secret) throw new Error('Commerce gateway is not configured');
  const response = await fetch(`${url}${path}`, { ...options, cache: 'no-store', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'x-auterra-gateway': secret, 'x-publishable-api-key': process.env.MEDUSA_PUBLISHABLE_KEY || '', ...(owner ? { 'x-auterra-owner': owner } : {}), ...options.headers } });
  const body = await response.json().catch(() => ({ message: 'Commerce returned an invalid response' }));
  if (!response.ok) throw Object.assign(new Error(body.message || 'Commerce request failed'), { status: response.status });
  return body;
}

/** Read the current customer's discount once per request for server-rendered price display. */
export const customerDiscount = cache(async (): Promise<number> => {
  // A revoked session must stop receiving member pricing immediately, so verify before reading.
  const session = await readVerifiedSession();
  if (!session) return 0;
  try {
    const { account } = await commerce('/auterra/account', { headers: accountHeaders(session) });
    // Mirrors the server snapshot rule: a blocked account is never quoted member prices.
    if (account?.status === 'blocked') return 0;
    const percent = Number(account?.discount_percent);
    return Number.isFinite(percent) && percent > 0 ? Math.min(50, Math.trunc(percent)) : 0;
  } catch {
    // A missing or unreachable account must never silently grant a discount.
    return 0;
  }
});

/** Guard mutations against cross-origin form and fetch submissions. */
export async function checkOrigin(request: Request) {
  const incoming = await headers();
  const origin = incoming.get('origin');
  const allowed = (process.env.STOREFRONT_ORIGIN || 'http://127.0.0.1:3000').split(',');
  // Next's internal Request URL can use localhost even when the public Host is 127.0.0.1.
  if (!origin || !allowed.includes(origin) || new URL(origin).host !== request.headers.get('host')) throw Object.assign(new Error('ORIGIN_DENIED'), { status: 403 });
}

/** Convert backend failures to a bounded client response without exposing configuration or stack traces. */
export function apiError(error: unknown) {
  const e = error as { status?: number; message?: string };
  const status = e.status && e.status >= 400 && e.status < 500 ? e.status : 503;
  return Response.json({ message: status === 503 ? 'Сервис временно недоступен. Попробуйте ещё раз.' : e.message }, { status });
}

/** Pull public identity fields from a Medusa line without exposing private product metadata blobs. */
function publicCartItem(item: any) {
  const metadata = item.product?.metadata || item.variant?.product?.metadata || {};
  const title = String(item.product_title || item.title || '').slice(0, 200);
  const article = String(metadata.public_article || item.variant_sku || item.variant?.sku || '').slice(0, 80);
  const brand = String(metadata.brand || '').slice(0, 80);
  const model = String(metadata.model || metadata.vehicle_model || '').slice(0, 80);
  return {
    id: item.id,
    title,
    article,
    brand,
    model,
    variant_id: item.variant_id,
    quantity: item.quantity,
    unit_price: Number(item.unit_price) > 0 ? Number(item.unit_price) : null,
  };
}

/** Remove private Medusa metadata and attach a confirmation version for the exact visible basket. */
export function publicCart(cart: any, discountPercent = 0) {
  const items = (cart.items || []).map(publicCartItem);
  const quoted = items.map((item: any) => [item.variant_id, item.quantity, item.unit_price]).sort((a: any[], b: any[]) => String(a[0]).localeCompare(String(b[0])));
  // quote_version stays bound to base prices so a discount can never mask a real price change.
  const quote_version = createHash('sha256').update(JSON.stringify(quoted)).digest('hex');
  return {
    id: cart.id,
    items: items.map((item: any) => ({ ...item, effective_unit_price: effectivePrice(item.unit_price, discountPercent) })),
    discount: discountView(items, discountPercent),
    quote_version,
  };
}

/** Overlay catalog identity onto cart lines when Medusa omits Auterra metadata on the store cart. */
export async function publicCartWithCatalog(cart: any, discountPercent = 0) {
  const projected = publicCart(cart, discountPercent);
  try {
    const { products } = await commerce('/auterra/catalog');
    const byVariant = new Map<string, { title?: string; article?: string; brand?: string; model?: string; handle?: string; thumbnail?: string | null; image_index?: number | null; demo?: boolean }>(
      (products || []).map((product: any) => [String(product.variant_id), product]),
    );
    return {
      ...projected,
      items: projected.items.map((item: { id: string; title: string; article: string; brand: string; model: string; variant_id: string; quantity: number; unit_price: number | null; effective_unit_price: number | null }) => {
        const product = byVariant.get(item.variant_id);
        if (!product) return item;
        return {
          ...item,
          title: product.title || item.title,
          article: product.article || item.article,
          brand: product.brand || item.brand,
          model: product.model || item.model,
          handle: product.handle,
          thumbnail: product.thumbnail ?? null,
          image_index: product.image_index ?? null,
          demo: product.demo === true,
        };
      }),
    };
  } catch {
    return projected;
  }
}
