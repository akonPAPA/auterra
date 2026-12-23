// Submit a quote for the signed cart, retaining cart contents on any upstream error.
import { accountHeaders, readVerifiedSession } from '@/lib/auth';
import { apiError, cartCookie, checkOrigin, commerce, session } from '@/lib/commerce';
import { withCartMutation } from '@/lib/cart-queue';

/** Create a quote request using the server-established owner and cart capability. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const owner = await session();
    const cartId = await cartCookie();
    if (!owner || !cartId) return Response.json({ message: 'Корзина пуста' }, { status: 400 });
    const body = await request.json();
    // The signed-in subject is attached server-side; a client cannot claim a discount by asking for one.
    const customerSession = await readVerifiedSession();
    const result = await withCartMutation(owner, () => commerce('/auterra/sales-requests', {
      method: 'POST',
      headers: accountHeaders(customerSession),
      body: JSON.stringify({ cart_id: cartId, idempotency_key: body.idempotency_key, quote_version: body.quote_version, customer: body.customer }),
    }, owner));
    // Keep the cart until the browser acknowledges success, allowing a lost response to be replayed safely.
    return Response.json(result, { status: 201 });
  } catch (e) { return apiError(e); }
}
