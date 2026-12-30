import { SESSION_COOKIE_NAME } from "@acme/shared/constants/app"
import { type NextRequest, NextResponse } from "next/server"

import { isAppPath, PATHNAME_HEADER, signInUrl } from "@/lib/routes"

/**
 * The cheap check in front of `(app)` (architecture 05 § The session): an app
 * route requested with no session cookie goes to `/sign-in?next=<path>`, so a
 * signed-out visitor never sees a shell. A cookie proves nothing, so a request
 * that carries one passes, with its path recorded in `x-pathname` for the
 * `(app)` layout, which asks `GET /auth/me` and is the real gate.
 *
 * Nothing else is redirected here. `/sign-in` and `/sign-up` decide for
 * themselves, with the API, whether a cookie is still a session — a proxy
 * that bounced every cookie away from them would loop on an expired one.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  if (!isAppPath(pathname)) return NextResponse.next()

  const path = `${pathname}${search}`
  if (!request.cookies.get(SESSION_COOKIE_NAME)?.value) {
    return NextResponse.redirect(new URL(signInUrl(path), request.url))
  }

  // Set, never trusted as sent: whatever the browser put here is replaced.
  const headers = new Headers(request.headers)
  headers.set(PATHNAME_HEADER, path)
  return NextResponse.next({ request: { headers } })
}

export const config = {
  // Every page route; not the Next internals, not a file with an extension.
  // Whether a path needs a session is `isAppPath`'s answer, not the matcher's.
  matcher: ["/((?!api/|_next/|favicon.ico|.*\\..*).*)"],
}
