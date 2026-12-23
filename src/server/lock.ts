const queues = new Map<string, Promise<unknown>>();

/** Runs jobs for the same key one after another, so two writes cannot interleave. */
export function withLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(job);
  queues.set(key, next);
  return next;
}
