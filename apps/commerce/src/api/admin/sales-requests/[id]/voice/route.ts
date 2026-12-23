// Stream a request's voice note to an authenticated manager; the audio has no public URL and is never cached.
import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http';
import { ContainerRegistrationKeys } from '@medusajs/framework/utils';
import { readVoiceNote } from '../../../../../lib/voice-note';

const EXTENSIONS: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };

/** Return the stored recording with the server-detected type so the browser cannot be talked into another one. */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id;
  if (!/^[A-Za-z0-9_]{1,80}$/.test(id)) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  const note = await readVoiceNote(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION), id);
  if (!note) { res.status(404).json({ message: 'NOT_FOUND' }); return; }
  res.setHeader('Content-Type', note.mime);
  res.setHeader('Content-Length', String(note.data.length));
  res.setHeader('Content-Disposition', `inline; filename="voice-${id}.${EXTENSIONS[note.mime] || 'bin'}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).end(note.data);
}
