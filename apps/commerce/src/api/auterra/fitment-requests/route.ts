// Save an owner-bound manual VIN/frame selection request in the same durable manager queue as cart inquiries.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { z } from 'zod';
import { VehicleInput, inspectVehicle } from '../../../lib/vehicle';
import { RequestInput, fingerprint } from '../../../lib/request-policy';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';
const Input = z.object({ idempotency_key: z.string().uuid(), customer: RequestInput.shape.customer, vehicle: VehicleInput, part: z.string().trim().min(2).max(300) }).strict();

/** Validate the full request and retain retries without claiming an automatically identified compatible product. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Input.safeParse(req.body); const owner = req.headers['x-auterra-owner'];
  if (!parsed.success || typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) { res.status(400).json({ message: 'Проверьте контакты, номер автомобиля, деталь и согласие' }); return; }
  let vehicle;
  try { vehicle = inspectVehicle(parsed.data.vehicle); } catch (error) { res.status(400).json({ message: (error as Error).message }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const input = parsed.data; const key = fingerprint(['fitment', owner, input.idempotency_key]); const hash = fingerprint(input);
  const existing = await service.listSalesRequests({ idempotency_key: key });
  if (existing[0]) { if (existing[0].input_hash !== hash) { res.status(409).json({ message: 'IDEMPOTENCY_CONFLICT' }); return; } res.json({ request: { id: existing[0].id, status: existing[0].status } }); return; }
  try {
    const record = await service.createSalesRequests({ owner_hash: owner, idempotency_key: key, input_hash: hash, customer: { ...input.customer, vehicle: { ...input.vehicle, kind: vehicle.kind, identifier: vehicle.identifier, fitment: 'unverified' }, requested_part: input.part, request_type: 'fitment' }, items: [], history: [{ status: 'submitted', at: new Date().toISOString(), actor: 'customer' }] });
    res.status(201).json({ request: { id: record.id, status: record.status } });
  } catch (error) {
    const [replay] = await service.listSalesRequests({ idempotency_key: key });
    if (replay?.input_hash === hash) { res.json({ request: { id: replay.id, status: replay.status } }); return; }
    throw error;
  }
}
