// Establish browser ownership for a durable VIN selection request without requiring or clearing a shopping cart.
import { apiError, checkOrigin, commerce, session } from '@/lib/commerce';
/** Create a manager inquiry using the signed session identity rather than any client-supplied owner. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request); const text = await request.text(); if (text.length > 8000) return Response.json({ message: 'Слишком большой запрос' }, { status: 400 });
    const owner = await session(true);
    return Response.json(await commerce('/auterra/fitment-requests', { method: 'POST', body: text }, owner), { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
