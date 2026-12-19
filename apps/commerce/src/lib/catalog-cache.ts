// Coalesce concurrent catalog reads into one asynchronous load and expire only public, non-personal data.
/** Create a generation-aware single-flight cache; invalidated in-flight values cannot repopulate stale state. */
export function createCatalogCache<T>(ttlMs = 15000) {
  let value: T | undefined; let expires = 0; let generation = 0;
  let pending: { generation: number; promise: Promise<T> } | undefined;
  return {
    /** Share one database/index build between all requests until the public snapshot expires. */
    async get(load: () => Promise<T>): Promise<T> {
      if (value !== undefined && Date.now() < expires) return value;
      if (pending?.generation === generation) return pending.promise;
      const current = generation;
      const promise = load().then(result => { if (current === generation) { value = result; expires = Date.now() + ttlMs; } return result; }).finally(() => { if (pending?.generation === current) pending = undefined; });
      pending = { generation: current, promise }; return promise;
    },
    /** Invalidate after a write without cancelling readers that already hold an immutable snapshot. */
    invalidate() { generation++; value = undefined; expires = 0; pending = undefined; },
  };
}
