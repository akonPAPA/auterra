// Save an owner-bound manual VIN/frame selection request in the same durable manager queue as cart inquiries.
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { ContainerRegistrationKeys } from '@medusajs/framework/utils';
import { z } from 'zod';
import { VehicleInput, inspectVehicle } from '../../../lib/vehicle';
import { RequestInput, fingerprint } from '../../../lib/request-policy';
import { VoiceInput, decodeVoice, saveVoiceNote, type DecodedVoice } from '../../../lib/voice-note';
import { SALES_REQUEST_MODULE } from '../../../modules/sales-request';
import type SalesRequestService from '../../../modules/sales-request/service';
// A voice note may replace the typed description, but the request must still say what is needed one way or the other.
const Input = z.object({ idempotency_key: z.string().uuid(), customer: RequestInput.shape.customer, vehicle: VehicleInput, part: z.string().trim().max(300), voice: VoiceInput.optional() }).strict()
  .refine((value) => value.part.length >= 2 || value.voice !== undefined);

/** Validate the full request and retain retries without claiming an automatically identified compatible product. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Input.safeParse(req.body); const owner = req.headers['x-auterra-owner'];
  if (!parsed.success || typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) { res.status(400).json({ message: 'Проверьте контакты, номер автомобиля, деталь и согласие' }); return; }
  let vehicle;
  try { vehicle = inspectVehicle(parsed.data.vehicle); } catch (error) { res.status(400).json({ message: (error as Error).message }); return; }
  let voice: DecodedVoice | null = null;
  try { voice = parsed.data.voice ? decodeVoice(parsed.data.voice) : null; } catch { res.status(400).json({ message: 'Голосовое сообщение повреждено или записано в неподдерживаемом формате. Запишите его ещё раз.' }); return; }
  const service: SalesRequestService = req.scope.resolve(SALES_REQUEST_MODULE);
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const input = parsed.data; const key = fingerprint(['fitment', owner, input.idempotency_key]); const hash = fingerprint(input);
  /** Answer with the stored request, attaching the recording if an earlier attempt stopped before saving it. */
  const respond = async (record: { id: string; status: string }, status: number) => {
    if (voice) await saveVoiceNote(pg, record.id, voice);
    res.status(status).json({ request: { id: record.id, status: record.status } });
  };
  const existing = await service.listSalesRequests({ idempotency_key: key });
  if (existing[0]) { if (existing[0].input_hash !== hash) { res.status(409).json({ message: 'IDEMPOTENCY_CONFLICT' }); return; } await respond(existing[0], 200); return; }
  const voiceMeta = voice ? { duration_ms: voice.duration_ms, mime: voice.mime, size_bytes: voice.bytes.length } : null;
  try {
    const record = await service.createSalesRequests({ owner_hash: owner, idempotency_key: key, input_hash: hash, customer: { ...input.customer, vehicle: { ...input.vehicle, kind: vehicle.kind, identifier: vehicle.identifier, fitment: 'unverified' }, requested_part: input.part, request_type: 'fitment', voice_note: voiceMeta }, items: [], history: [{ status: 'submitted', at: new Date().toISOString(), actor: 'customer' }] });
    await respond(record, 201);
  } catch (error) {
    const [replay] = await service.listSalesRequests({ idempotency_key: key });
    if (replay?.input_hash === hash) { await respond(replay, 200); return; }
    throw error;
  }
}
