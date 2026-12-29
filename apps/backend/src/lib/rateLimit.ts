/** Sliding-window limiter kept in memory: one backend process serves the app,
 *  and losing the counts on a restart is acceptable. */
export interface Limiter {
  /** Count one attempt. False = over the limit (and not counted, so a client
   *  that keeps trying is let back in once the window passes). */
  take(key: string): boolean
  /** Take back the last attempt: it turned out not to be a guess. */
  refund(key: string): void
  /** Forget a key entirely. */
  reset(key: string): void
}

const MAX_KEYS = 10_000

export function createLimiter(
  { limit, windowMs, now = Date.now }: { limit: number; windowMs: number; now?: () => number },
): Limiter {
  const hits = new Map<string, number[]>()
  const recent = (key: string) => (hits.get(key) ?? []).filter((t) => now() - t < windowMs)

  return {
    take(key) {
      const list = recent(key)
      if (list.length >= limit) { hits.set(key, list); return false }
      if (!hits.has(key) && hits.size >= MAX_KEYS) {
        for (const k of hits.keys()) if (recent(k).length === 0) hits.delete(k)
        // Still full of live keys: drop the oldest one, never everyone's count.
        if (hits.size >= MAX_KEYS) hits.delete(hits.keys().next().value!)
      }
      hits.set(key, [...list, now()])
      return true
    },
    refund(key) {
      const list = recent(key).slice(0, -1)
      if (list.length) hits.set(key, list); else hits.delete(key)
    },
    reset(key) { hits.delete(key) },
  }
}
