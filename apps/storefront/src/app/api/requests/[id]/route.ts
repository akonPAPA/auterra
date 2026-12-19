// Fetch private request status without accepting a caller-supplied owner identity.
import { apiError, commerce, session } from '@/lib/commerce';

/** Return the current session's request or an indistinguishable not-found result. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const owner = await session();
    if (!owner) return Response.json({ message: 'NOT_FOUND' }, { status: 404 });
    const { id } = await context.params;
    return Response.json(await commerce(`/auterra/sales-requests/${encodeURIComponent(id)}`, {}, owner), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) { return apiError(e); }
}
