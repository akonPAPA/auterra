// Server-only commerce client: protect service credentials and session ownership at the BFF boundary.
import 'server-only';
import { cookies, headers } from 'next/headers';
import { createHmac, randomBytes, createHash, timingSafeEqual } from 'node:crypto';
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

/** Guard mutations against cross-origin form and fetch submissions. */
export async function checkOrigin(request: Request) {
  const incoming = await headers();
  const origin = incoming.get('origin');
  if (origin !== new URL(request.url).origin) throw Object.assign(new Error('ORIGIN_DENIED'), { status: 403 });
}

/** Convert backend failures to a bounded client response without exposing configuration or stack traces. */
export function apiError(error: unknown) {
  const e = error as { status?: number; message?: string };
  const status = e.status && e.status >= 400 && e.status < 500 ? e.status : 503;
  return Response.json({ message: status === 503 ? 'Сервис временно недоступен. Попробуйте ещё раз.' : e.message }, { status });
}
