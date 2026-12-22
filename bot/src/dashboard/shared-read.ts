/** Coalesce concurrent reads; cache successes briefly, never cache failures. */
export class SharedRead<K, V> {
  private entries = new Map<K, { promise: Promise<V>; expires: number }>();
  constructor(private ttlMs: number, private maxEntries = 256) {}
  get(key: K, load: () => Promise<V>): Promise<V> {
    const now = Date.now();
    const cached = this.entries.get(key);
    if (cached && cached.expires > now) return cached.promise;
    for (const [oldKey, entry] of this.entries) if (entry.expires <= now) this.entries.delete(oldKey);
    // Do not evict active loads; beyond the bound, use an uncached fresh read.
    if (!cached && this.entries.size >= this.maxEntries) return load();
    const entry = { promise: Promise.resolve().then(load), expires: Infinity };
    this.entries.set(key, entry);
    entry.promise.then(() => { entry.expires = Date.now() + this.ttlMs; }, () => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.promise;
  }
}
