// Serialize one browser owner's cart writes in this BFF process while unrelated customers continue concurrently.
const queues = new Map<string, { tail: Promise<unknown>; size: number }>();
/** Bound queued work and release records after success or failure; production multi-process locking belongs in Medusa/Redis. */
export async function withCartMutation<T>(owner: string, operation: () => Promise<T>): Promise<T> {
  const previous = queues.get(owner);
  if ((previous?.size || 0) >= 12 || (!previous && queues.size >= 512)) throw Object.assign(new Error('Слишком много изменений корзины. Попробуйте через несколько секунд.'), { status: 429 });
  const entry = previous || { tail: Promise.resolve(), size: 0 };
  const current = entry.tail.catch(() => undefined).then(operation);
  entry.tail = current; entry.size++; queues.set(owner, entry);
  try { return await current; }
  finally { entry.size--; if (!entry.size && queues.get(owner) === entry) queues.delete(owner); }
}
