/**
 * The wait a `429` names, as a person reads it: seconds under a minute, and
 * whole minutes past one — the sign-in lockout's window is fifteen of them
 * (scope 01). One sentence for every place that says the refusal: a form
 * that says it in place, and the query client's toast for a write with
 * nowhere of its own.
 */
export function rateLimited(error: {
  retryAfterSeconds: number | null
}): string {
  const seconds = error.retryAfterSeconds
  if (!seconds) return "Too many attempts. Wait a moment before trying again."
  if (seconds <= 60)
    return `Too many attempts. Try again in ${seconds} seconds.`
  const minutes = Math.ceil(seconds / 60)
  return `Too many attempts. Try again in ${minutes} minutes.`
}
