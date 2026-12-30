import "server-only"

import { SESSION_COOKIE_NAME } from "@acme/shared/constants"
import type { SessionEnvelope } from "@acme/shared"
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { cache } from "react"

import { apiData, isApiError } from "@/lib/api"
import { carryRefusal } from "@/lib/failure"
import { HOME_ROUTE, PATHNAME_HEADER, signInUrl } from "@/lib/routes"
import { sessionEndedUrl } from "@/lib/session-ended"

/**
 * The session for Server Components (architecture 05 § The session). The
 * cookie proves nothing on its own; `GET /auth/me` does, so every read here
 * forwards it and lets the API decide.
 *
 * Nested layouts and pages render in parallel, and a layout is not rendered
 * again on a client-side navigation, so a page that reads the API checks the
 * session itself (`withSession`) rather than trusting the layout to have done
 * it. `readSession` is memoised per request, so the layout and the page share
 * one `/auth/me`.
 */

/** Request options that carry the session cookie, and only that cookie. */
export async function sessionInit(): Promise<{
  headers: Record<string, string>
} | null> {
  const value = (await cookies()).get(SESSION_COOKIE_NAME)?.value
  return value
    ? { headers: { cookie: `${SESSION_COOKIE_NAME}=${value}` } }
    : null
}

/** The path and query `proxy.ts` recorded, for `next=` after a redirect. */
export async function currentPath(): Promise<string> {
  return (await headers()).get(PATHNAME_HEADER) ?? HOME_ROUTE
}

/**
 * The envelope, or `null` when there is no live session: no cookie, or one
 * the API no longer accepts. Anything else — the API down — is thrown to the
 * route's error boundary rather than mistaken for a signed-out visitor.
 */
export const readSession = cache(async (): Promise<SessionEnvelope | null> => {
  const init = await sessionInit()
  if (!init) return null
  try {
    return await apiData<SessionEnvelope>("/auth/me", init)
  } catch (error) {
    if (isApiError(error, "unauthenticated") || isApiError(error, "not_found"))
      return null
    throw error
  }
})

/**
 * For the pages that hand out a session, which send a signed-in visitor on
 * (scope 01). An API that cannot answer leaves the form reachable rather than
 * failing the page: signing in reports the outage itself.
 */
export async function hasLiveSession(): Promise<boolean> {
  try {
    return (await readSession()) !== null
  } catch {
    return false
  }
}

/**
 * Whether this browser still holds the cookie of a session the API refuses:
 * it ran out, or was signed out from somewhere else. `/sign-in` says a
 * session ended only when this is so. An API that cannot answer proves
 * nothing, so it reads as no.
 */
export async function holdsEndedSession(): Promise<boolean> {
  if (!(await sessionInit())) return false
  try {
    return (await readSession()) === null
  } catch {
    return false
  }
}

/**
 * The gate: the envelope, or a redirect to `/sign-in?next=<this path>`, so an
 * `(app)` route never renders without a live session. A cookie the API
 * refused goes there with the reason (`sessionEndedUrl`), so the card can say
 * the session ended; a visitor with no cookie has nothing to be told.
 */
export async function requireSession(): Promise<SessionEnvelope> {
  const session = await readSession()
  if (!session) {
    const path = await currentPath()
    redirect((await sessionInit()) ? sessionEndedUrl(path) : signInUrl(path))
  }
  return session
}

/**
 * One of a page's own reads, with the cookie forwarded. A session that ended
 * between the layout's check and this read sends the visitor to sign in, like
 * the layout would, and with the same reason; every other failure reaches the route's `error.tsx`. A
 * `403 forbidden` reaches it as a refusal that still names the role (scope
 * 16): Next strips a Server Component's error to its digest on the way, so
 * `carryRefusal` puts the API's sentence and request id in the digest.
 */
export async function withSession<T>(
  read: (init: { headers: Record<string, string> }) => Promise<T>
): Promise<T> {
  const init = await sessionInit()
  if (!init) redirect(signInUrl(await currentPath()))
  try {
    return await read(init)
  } catch (error) {
    if (isApiError(error, "unauthenticated")) {
      redirect(sessionEndedUrl(await currentPath()))
    }
    if (isApiError(error, "forbidden")) throw carryRefusal(error)
    throw error
  }
}
