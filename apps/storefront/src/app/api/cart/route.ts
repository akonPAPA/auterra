// Own the guest cart at the BFF; browsers provide variants/quantities, never authoritative prices or cart identities.
import { apiError, cartCookie, checkOrigin, commerce, customerDiscount, publicCartWithCatalog, session } from '@/lib/commerce';
import { withCartMutation } from '@/lib/cart-queue';

/** Return only the cart belonging to this signed browser session, priced for the current customer. */
export async function GET() {
  try {
    const owner = await session();
    const id = await cartCookie();
    if (!owner || !id) return Response.json({ cart: null });
    const { cart } = await commerce(`/store/carts/${encodeURIComponent(id)}`);
    if (cart.metadata?.owner_hash !== owner) return Response.json({ cart: null });
    return Response.json({ cart: await publicCartWithCatalog(cart, await customerDiscount()) });
  } catch (e) { return apiError(e); }
}

/** Add, change or remove a cart line through Medusa's upstream cart workflows. */
export async function POST(request: Request) {
  try {
    await checkOrigin(request);
    const body = await request.json();
    if (!['add', 'update', 'remove', 'clear'].includes(body.action) || !Number.isInteger(body.quantity ?? 1) || (body.quantity ?? 1) < 1 || (body.quantity ?? 1) > 99) return Response.json({ message: 'Некорректное количество' }, { status: 400 });
    const owner = await session(true);
    return await withCartMutation(owner!, async () => {
    if (body.action === 'clear') { await cartCookie(''); return Response.json({ cart: null }); }
    let id = await cartCookie();
    if (!id) {
      if (body.action !== 'add') return Response.json({ message: 'Корзина пуста' }, { status: 400 });
      const { cart } = await commerce('/store/carts', { method: 'POST', body: JSON.stringify({ region_id: process.env.MEDUSA_REGION_ID, currency_code: 'kzt', metadata: { owner_hash: owner } }) });
      id = cart.id; await cartCookie(cart.id);
    }
    const { cart: current } = await commerce(`/store/carts/${id}`);
    if (current.metadata?.owner_hash !== owner) return Response.json({ message: 'Корзина недоступна' }, { status: 404 });
    let path = `/store/carts/${id}/line-items`;
    let payload: Record<string, unknown> = {};
    let method = 'POST';
    if (body.action === 'add') {
      if (typeof body.variant_id !== 'string' || body.variant_id.length > 100) return Response.json({ message: 'Выберите товар' }, { status: 400 });
      const count = (current.items || []).filter((i: any) => i.variant_id === body.variant_id).reduce((n: number, i: any) => n + i.quantity, 0);
      if (count + (body.quantity ?? 1) > 99 || (current.items?.length || 0) >= 100) return Response.json({ message: 'Достигнут лимит корзины' }, { status: 400 });
      payload = { variant_id: body.variant_id, quantity: body.quantity ?? 1 };
    } else {
      if (typeof body.line_id !== 'string' || !current.items.some((i: any) => i.id === body.line_id)) return Response.json({ message: 'Позиция не найдена' }, { status: 404 });
      path += `/${encodeURIComponent(body.line_id)}`;
      payload = { quantity: body.quantity };
      if (body.action === 'remove') method = 'DELETE';
    }
    await commerce(path, { method, ...(method === 'POST' ? { body: JSON.stringify(payload) } : {}) });
    const updated = await commerce(`/store/carts/${id}`);
    return Response.json({ cart: await publicCartWithCatalog(updated.cart, await customerDiscount()) });
    });
  } catch (e) { return apiError(e); }
}
