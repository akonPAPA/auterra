// Product reviews through the BFF: reads are public; writes need a verified session and send intent only.
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

/** Forward the product handle and page offset; the caller's own review is attached only for a verified session. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const product = (params.get('product') || '').slice(0, 200);
    const offset = Math.max(0, Math.floor(Number(params.get('offset')) || 0));
    const session = await readVerifiedSession();
    const result = await commerce(`/auterra/reviews?${new URLSearchParams({ product, offset: String(offset) })}`, { headers: accountHeaders(session) });
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) { return apiError(e); }
}

/** Create or replace the caller's review. Only product, rating and text cross the boundary. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    const payload = { product: body?.product, rating: body?.rating, text: body?.text };
    const result = await commerce('/auterra/reviews', { method: 'POST', headers: accountHeaders(session), body: JSON.stringify(payload) });
    return Response.json(result);
  } catch (e) { return apiError(e); }
}
