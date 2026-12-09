/**
 * Replay guard (L3): event ids are remembered for a fixed TTL (the freshness window), never cleared
 * wholesale. `refill-worker/src/transport.js:29-31` used a `Set` that was cleared at 10 000 entries,
 * which let a flood reopen the replay window; this map only forgets ids whose TTL has passed.
 */
export class TtlSet {
  private readonly ttlMs: number
  // Insertion order == expiry order because the TTL is constant, so pruning stops at the first live entry.
  private readonly expires = new Map<string, number>()

  constructor(ttlMs: number) {
    if (!(ttlMs > 0)) throw new RangeError('ttlMs must be > 0')
    this.ttlMs = ttlMs
  }

  private prune(now: number): void {
    for (const [k, exp] of this.expires) {
      if (exp > now) break
      this.expires.delete(k)
    }
  }

  /** True if `key` was seen within the TTL. */
  has(key: string, now: number = Date.now()): boolean {
    this.prune(now)
    return this.expires.has(key)
  }

  /** Records `key`; returns `false` if it was already present (a replay/duplicate), `true` if new. */
  add(key: string, now: number = Date.now()): boolean {
    this.prune(now)
    if (this.expires.has(key)) return false
    this.expires.set(key, now + this.ttlMs)
    return true
  }

  get size(): number {
    return this.expires.size
  }
}
