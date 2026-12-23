// Establish browser ownership for a durable VIN selection request without requiring or clearing a shopping cart.
import { apiError, checkOrigin, commerce, session } from '@/lib/commerce';

/** A 2 MB voice note grows to about 2.8 million base64 characters; anything larger is rejected before parsing. */
const MAX_BODY_CHARS = 3_000_000;

/** Create a manager inquiry using the signed session identity rather than any client-supplied owner. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request); const text = await request.text(); if (text.length > MAX_BODY_CHARS) return Response.json({ message: 'Слишком большой запрос: голосовое сообщение должно быть не длиннее 2 минут' }, { status: 413 });
    const owner = await session(true);
    return Response.json(await commerce('/auterra/fitment-requests', { method: 'POST', body: text }, owner), { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
