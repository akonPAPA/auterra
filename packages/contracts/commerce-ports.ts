// Future checkout adapters return explicit external-operation evidence; no caller can turn a pending operation into a confirmed one.
export type Operation<T> =
  | { state: 'confirmed'; operationId: string; value: T }
  | { state: 'pending' | 'unknown'; operationId: string }
  | { state: 'unavailable'; reason: string };
export type ActorCommand = { actorToken: string; idempotencyKey: string; expectedVersion: string };
export interface PricingPort {
  /** Obtain an authoritative quote for the exact customer and item quantities. */
  quote(input: ActorCommand & { customerId: string; items: { externalSku: string; quantity: number }[] }): Promise<Operation<{ quoteId: string; currency: 'KZT'; total: string; expiresAt: string }>>;
}
export interface ReservationPort {
  /** Reserve through Core/ERP and return the actual external operation result. */
  reserve(input: ActorCommand & { quoteId: string }): Promise<Operation<{ reservationId: string; expiresAt: string }>>;
  /** Reconcile an unknown result before any retry can duplicate an external reservation. */
  status(operationId: string): Promise<Operation<{ reservationId: string; expiresAt: string }>>;
}
export interface PaymentPort {
  /** Create a hosted provider session; the storefront never receives or stores card credentials. */
  createSession(input: ActorCommand & { reservationId: string; quoteId: string }): Promise<Operation<{ redirectUrl: string }>>;
  /** Accept payment state only from authenticated provider verification. */
  status(operationId: string): Promise<Operation<{ paymentId: string; status: 'pending' | 'paid' | 'failed' | 'refunded' }>>;
}
export interface DeliveryPort {
  /** Ask an actual delivery adapter for an offer rather than presenting an invented fee or ETA. */
  quote(input: { city: string; itemIds: string[] }): Promise<Operation<{ offerId: string; fee: string; currency: 'KZT'; description: string }>>;
}
