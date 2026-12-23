// Voice notes attached to fitment requests: validated by content and kept in a private table, never in public storage.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const VOICE_MAX_BYTES = 2 * 1024 * 1024;
export const VOICE_MAX_MS = 120_000;

type VoiceMime = 'audio/webm' | 'audio/ogg' | 'audio/mp4';
type Connection = { raw: (statement: string, bindings: unknown[]) => Promise<{ rows: Record<string, any>[] }> };

/** The browser sends only the recording and its length; the container type is derived from the bytes. */
export const VoiceInput = z.object({
  duration_ms: z.number().int().min(500).max(VOICE_MAX_MS),
  data: z.string().min(16).max(Math.ceil(VOICE_MAX_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

export type DecodedVoice = { mime: VoiceMime; duration_ms: number; bytes: Buffer };

/** Identify the audio container from its signature; a declared content type is never trusted. */
export function sniffAudio(bytes: Buffer): VoiceMime | null {
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('latin1') === 'OggS') return 'audio/ogg';
  if (bytes.length >= 8 && bytes.subarray(4, 8).toString('latin1') === 'ftyp') return 'audio/mp4';
  return null;
}

/** Decode and verify a submitted recording; throws VOICE_INVALID for anything that is not bounded audio. */
export function decodeVoice(input: z.infer<typeof VoiceInput>): DecodedVoice {
  const bytes = Buffer.from(input.data, 'base64');
  const mime = bytes.length && bytes.length <= VOICE_MAX_BYTES ? sniffAudio(bytes) : null;
  if (!mime) throw new Error('VOICE_INVALID');
  return { mime, duration_ms: input.duration_ms, bytes };
}

/** Store the recording once per request; a retry of the same submission is a no-op. */
export async function saveVoiceNote(connection: Connection, requestId: string, voice: DecodedVoice) {
  await connection.raw(
    'INSERT INTO request_voice_note (id, sales_request_id, mime, duration_ms, size_bytes, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (sales_request_id) DO NOTHING',
    [`rvn_${randomUUID().replace(/-/g, '')}`, requestId, voice.mime, voice.duration_ms, voice.bytes.length, voice.bytes],
  );
}

/** Read the recording of a live request for the manager; a deleted request hides its audio too. */
export async function readVoiceNote(connection: Connection, requestId: string) {
  const result = await connection.raw(
    'SELECT v.mime, v.size_bytes, v.data FROM request_voice_note v JOIN sales_request r ON r.id = v.sales_request_id AND r.deleted_at IS NULL WHERE v.sales_request_id = ? LIMIT 1',
    [requestId],
  );
  const row = result.rows[0];
  return row ? { mime: String(row.mime), size: Number(row.size_bytes), data: row.data as Buffer } : null;
}
