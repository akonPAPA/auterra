// Compare-and-set writes target only this custom module's tables and keep audit/version changes in one SQL statement.
type Connection = { raw: (statement: string, bindings: unknown[]) => Promise<{ rows: Record<string, any>[] }> };

/** Atomically append a status event only when the displayed request version and status still match. */
export async function transitionRequest(connection: Connection, input: { id: string; version: number; from: string; to: string; actor: string }) {
  const event = JSON.stringify([{ status: input.to, at: new Date().toISOString(), actor: input.actor }]);
  const result = await connection.raw('UPDATE sales_request SET status = ?, version = version + 1, history = history || ?::jsonb, updated_at = now() WHERE id = ? AND version = ? AND status = ? AND deleted_at IS NULL RETURNING *', [input.to, event, input.id, input.version, input.from]);
  return result.rows[0] || null;
}

/** Claim one import confirmation at the database boundary rather than relying on an in-memory check. */
export async function claimImport(connection: Connection, id: string, from: string) {
  if (!['preview', 'failed'].includes(from)) return false;
  const result = await connection.raw("UPDATE catalog_import SET status = 'running', updated_at = now() WHERE id = ? AND status = ? AND deleted_at IS NULL RETURNING id", [id, from]);
  return result.rows.length === 1;
}
