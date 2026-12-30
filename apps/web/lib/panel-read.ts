import "server-only"

import { unstable_rethrow } from "next/navigation"

import { type Failure, failureOf } from "@/lib/failure"
import { errorFields, log } from "@/lib/logger"

/** One panel's read: its data, or what its own failure shows. */
export type PanelRead<T> =
  { ok: true; data: T } | { ok: false; failure: Failure }

/**
 * A panel's read on a page of several (scope 08's inventory: the dashboard's
 * per-panel retry). A failure stays with the panel that asked — the rest of
 * the page renders, and the panel says what failed with a retry — rather
 * than failing the route. Next's own control flow is not a failure: a
 * `redirect()` from `withSession` (the session ended) or a `notFound()`
 * passes straight through.
 *
 * A swallowed failure never reaches `instrumentation.ts`, so it is logged
 * here. When the API did not answer there is no request id to quote, so the
 * reference is one made for this line.
 */
export async function readPanel<T>(
  read: () => Promise<T>
): Promise<PanelRead<T>> {
  try {
    return { ok: true, data: await read() }
  } catch (error) {
    unstable_rethrow(error)
    const failure = failureOf(error)
    const reference = failure.reference ?? crypto.randomUUID()
    log.error("panel read failed", { reference, ...errorFields(error) })
    return { ok: false, failure: { ...failure, reference } }
  }
}
