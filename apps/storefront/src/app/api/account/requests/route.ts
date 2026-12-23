// List the signed-in customer's own requests with bounded pagination.
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, commerce } from '@/lib/commerce';

/** Forward only the offset; the subject identifies the customer on the server. */
export async function GET(request: Request) {
  try {
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    const offset = Math.max(0, Math.floor(Number(new URL(request.url).searchParams.get('offset')) || 0));
    const result = await commerce(`/auterra/account/requests?offset=${offset}`, { headers: accountHeaders(session) });
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return apiError(e); }
}
