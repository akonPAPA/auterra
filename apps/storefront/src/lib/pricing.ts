// Price projection for signed-in customers. The percent is always supplied by the server session,
// never by a request body, URL parameter or local storage.
export const MAX_DISCOUNT_PERCENT = 50;

/** Clamp any incoming value into the legal discount range. */
export function clampDiscount(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(MAX_DISCOUNT_PERCENT, Math.max(0, Math.trunc(numeric)));
}

/** Apply a discount to a base price; an unknown price stays unknown instead of becoming free. */
export function effectivePrice(base: number | null | undefined, percent: number): number | null {
  if (base === null || base === undefined || !Number.isFinite(base) || base <= 0) return null;
  const clamped = clampDiscount(percent);
  if (!clamped) return Math.round(base);
  return Math.round((base * (100 - clamped)) / 100);
}

/** Format a tenge amount consistently across catalog, cart and account surfaces. */
export function formatTenge(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Цена по запросу';
  return `${new Intl.NumberFormat('ru-KZ').format(Math.round(value))} ₸`;
}

export type DiscountView = { percent: number; base_total: number; total: number };

/** Sum a cart with the discount applied per line, ignoring lines whose price is still unknown. */
export function cartTotals(items: { unit_price: number | null; quantity: number }[], percent: number) {
  let base = 0;
  let total = 0;
  for (const item of items) {
    const line = effectivePrice(item.unit_price, 0);
    if (line === null) continue;
    base += line * item.quantity;
    total += (effectivePrice(item.unit_price, percent) ?? line) * item.quantity;
  }
  return { base_total: base, total };
}

/** Build the discount block for a response, or null when the customer has no discount. */
export function discountView(items: { unit_price: number | null; quantity: number }[], percent: number): DiscountView | null {
  const clamped = clampDiscount(percent);
  if (!clamped) return null;
  const { base_total, total } = cartTotals(items, clamped);
  if (base_total <= 0) return null;
  return { percent: clamped, base_total, total };
}
