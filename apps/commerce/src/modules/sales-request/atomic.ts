// Compare-and-set writes target only this custom module's tables and keep audit/version changes in one SQL statement.
type Connection = { raw: (statement: string, bindings: unknown[]) => Promise<{ rows: Record<string, any>[] }> };

/** Atomically append a status event only when the displayed request version and status still match. */
export async function transitionRequest(connection: Connection, input: { id: string; version: number; from: string; to: string; actor: string }) {
  const event = JSON.stringify([{ status: input.to, at: new Date().toISOString(), actor: input.actor }]);
  const result = await connection.raw('UPDATE sales_request SET status = ?, version = version + 1, history = history || ?::jsonb, updated_at = now() WHERE id = ? AND version = ? AND status = ? AND deleted_at IS NULL RETURNING *', [input.to, event, input.id, input.version, input.from]);
  return result.rows[0] || null;
}

/** Apply a moderation decision only when the review is still at the version the manager saw. */
export async function moderateReview(connection: Connection, input: { id: string; version: number; status: 'approved' | 'rejected'; note: string; actor: string }) {
  const event = JSON.stringify([{ at: new Date().toISOString(), actor: 'manager', action: input.status, detail: input.note, actor_id: input.actor }]);
  const result = await connection.raw("UPDATE product_review SET status = ?, moderation_note = ?, version = version + 1, history = (history || ?::jsonb), updated_at = now() WHERE id = ? AND version = ? AND deleted_at IS NULL RETURNING *", [input.status, input.note, event, input.id, input.version]);
  return result.rows[0] || null;
}

/** Replace the author's review text and send it back to moderation, appending history without a read-modify-write gap. */
export async function editReview(connection: Connection, input: { id: string; subject: string; rating: number; text: string; author: string; title: string; verified: boolean }) {
  const event = JSON.stringify([{ at: new Date().toISOString(), actor: 'customer', action: 'edited' }]);
  const result = await connection.raw("UPDATE product_review SET rating = ?, text = ?, author_name = ?, product_title = ?, verified_purchase = ?, status = 'pending', moderation_note = '', version = version + 1, history = (history || ?::jsonb), updated_at = now() WHERE id = ? AND subject_hash = ? AND deleted_at IS NULL RETURNING *", [input.rating, input.text, input.author, input.title, input.verified, event, input.id, input.subject]);
  return result.rows[0] || null;
}

/** Claim one import confirmation at the database boundary rather than relying on an in-memory check. */
export async function claimImport(connection: Connection, id: string, from: string) {
  if (!['preview', 'failed'].includes(from)) return false;
  const result = await connection.raw("UPDATE catalog_import SET status = 'running', updated_at = now() WHERE id = ? AND status = ? AND deleted_at IS NULL RETURNING id", [id, from]);
  return result.rows.length === 1;
}
