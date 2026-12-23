// Remove the caller's own review; ownership is enforced by the commerce service from the verified subject.
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, checkOrigin, commerce } from '@/lib/commerce';

/** Delete one review by id; another customer's id is indistinguishable from a missing one. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await checkOrigin(request);
    const session = await readVerifiedSession();
    if (!session) return Response.json({ message: 'AUTH_REQUIRED' }, { status: 401 });
    const id = (await params).id;
    if (!/^[A-Za-z0-9_]{6,64}$/.test(id)) return Response.json({ message: 'NOT_FOUND' }, { status: 404 });
    await commerce(`/auterra/reviews/${id}`, { method: 'DELETE', headers: accountHeaders(session) });
    return new Response(null, { status: 204 });
  } catch (e) { return apiError(e); }
}
