// Project a saved quote request into owner-safe and manager-safe views; internal hashes never leave the server.
export const REQUEST_STATUSES = ['submitted', 'in_review', 'awaiting_customer', 'converted', 'cancelled'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Minimal stored shape shared by the module record and the manager projection. */
export type StoredRequest = {
  id: string;
  status: string;
  version: number;
  customer: Record<string, unknown>;
  items: Record<string, unknown>[];
  history: Record<string, unknown>[];
  created_at: string | Date;
};

export type RequestEvent = { status: string; at: string; actor: 'customer' | 'manager' };
export type VehicleView = { kind: string; identifier: string; make: string; model: string; year: string; engine: string };

/** Bound every string that reaches a response so a corrupt row cannot amplify the payload. */
function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Accept only known statuses so an unexpected database value cannot reach the client. */
function status(value: unknown): string {
  return typeof value === 'string' && (REQUEST_STATUSES as readonly string[]).includes(value) ? value : 'submitted';
}

/** Keep the customer's own timeline while replacing internal actor IDs with a role label. */
export function publicHistory(history: unknown): RequestEvent[] {
  if (!Array.isArray(history)) return [];
  return history.slice(-20).map((event): RequestEvent => {
    const row = (event || {}) as Record<string, unknown>;
    const at = typeof row.at === 'string' && !Number.isNaN(Date.parse(row.at)) ? row.at : '';
    return { status: status(row.status), at, actor: row.actor === 'customer' ? 'customer' : 'manager' };
  }).filter((event) => event.at !== '');
}

/** Return the submitted vehicle identifiers a customer needs to confirm their own request. */
export function vehicleView(value: unknown): VehicleView | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const identifier = text(row.identifier, 30);
  if (!identifier) return null;
  return {
    kind: row.kind === 'frame' ? 'frame' : 'vin',
    identifier,
    make: text(row.make, 80),
    model: text(row.model, 80),
    year: text(row.year, 4),
    engine: text(row.engine, 80),
  };
}

/** Project the customer-facing lines without exposing quoted internals or the contact record. */
function publicItems(items: unknown) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 100).map((item) => {
    const row = (item || {}) as Record<string, unknown>;
    const unit = Number(row.quoted_unit_price);
    const effective = Number(row.effective_unit_price);
    return {
      variant_id: text(row.variant_id, 100),
      title: text(row.title, 200),
      article: text(row.article, 80),
      brand: text(row.brand, 80),
      model: text(row.model, 80),
      quantity: Number.isInteger(row.quantity) && (row.quantity as number) > 0 ? Math.min(row.quantity as number, 99) : 1,
      quoted_unit_price: Number.isFinite(unit) && unit > 0 ? unit : null,
      effective_unit_price: Number.isFinite(effective) && effective > 0 ? effective : null,
    };
  });
}

/** Owner-facing view: status, safe history, submitted vehicle, discount snapshot and quoted lines only. */
export function publicRequestView(record: Record<string, any>) {
  const customer = record.customer || {};
  return {
    id: record.id,
    status: status(record.status),
    version: record.version,
    created_at: record.created_at,
    request_type: customer.request_type === 'fitment' ? 'fitment' : 'cart',
    requested_part: text(customer.requested_part, 300) || null,
    discount_percent: Number.isFinite(Number(record.discount_percent)) ? Math.min(50, Math.max(0, Math.trunc(Number(record.discount_percent)))) : 0,
    vehicle: vehicleView(customer.vehicle),
    items: publicItems(record.items),
    history: publicHistory(record.history),
  };
}

/** Manager view keeps the contact record but drops owner hashes, idempotency keys and input hashes. */
export function adminRequestView(record: Record<string, any>) {
  return {
    id: record.id,
    status: status(record.status),
    version: record.version,
    created_at: record.created_at,
    discount_percent: Number.isFinite(Number(record.discount_percent)) ? Math.min(50, Math.max(0, Math.trunc(Number(record.discount_percent)))) : 0,
    /** Whether a signed-in customer sent it; the subject hash itself stays server-side. */
    registered_customer: typeof record.subject_hash === 'string' && record.subject_hash.length > 0,
    customer: record.customer || {},
    items: publicItems(record.items),
    history: publicHistory(record.history),
  };
}
