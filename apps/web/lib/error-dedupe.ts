/**
 * Next.js reports the same failure more than once: the RSC render and the
 * client navigation that follows it both reach `onRequestError`, and a retry
 * adds another copy a moment later. Logged as-is, one incident reads like
 * three, and the count on a dashboard is wrong in the direction that matters.
 *
 * Deliberately in memory and per instance: this is noise control on one
 * server, not a distributed lock. The worst case is a duplicate line.
 */

/** Two reports of the same error further apart than this are two incidents. */
const WINDOW_MS = 10_000

/** Bounded, so a long-lived server cannot accumulate keys without limit. */
const MAX_TRACKED = 200

/**
 * Returns a predicate that answers "have we just logged this one?" — `false`
 * the first time it sees a key, `true` for a repeat inside the window.
 */
export function createErrorDedupe(
  windowMs: number = WINDOW_MS
): (key: string) => boolean {
  const seen = new Map<string, number>()

  return function alreadyReported(key: string): boolean {
    const now = Date.now()
    for (const [entry, at] of seen) {
      if (now - at > windowMs) seen.delete(entry)
    }
    if (seen.has(key)) return true
    // Nothing clever to evict: keys are worthless once they are cold, and the
    // window means the whole map is cold within seconds.
    if (seen.size >= MAX_TRACKED) seen.clear()
    seen.set(key, now)
    return false
  }
}
