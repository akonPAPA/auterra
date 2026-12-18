// Submit a quote for the signed cart, retaining cart contents on any upstream error.
import { apiError, cartCookie, checkOrigin, commerce, session } from '@/lib/commerce';

/** Create a quote request using the server-established owner and cart capability. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const owner = await session();
    const cartId = await cartCookie();
    if (!owner || !cartId) return Response.json({ message: 'Корзина пуста' }, { status: 400 });
    const body = await request.json();
    const result = await commerce('/auterra/sales-requests', { method: 'POST', body: JSON.stringify({ cart_id: cartId, idempotency_key: body.idempotency_key, customer: body.customer }) }, owner);
    // A successful submission starts a new cart while leaving the immutable request available by its owner.
    await cartCookie('');
    return Response.json(result, { status: 201 });
  } catch (e) { return apiError(e); }
}
