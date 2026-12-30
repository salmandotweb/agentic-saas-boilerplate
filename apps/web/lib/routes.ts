/**
 * Every path the web app owns, named once.
 *
 * The proxy, the query client and navigation all have to agree on what is a
 * public page and what needs a session, so the answer lives here rather than
 * as a string literal in each of them. A route rename is one edit.
 *
 * Deliberately dependency-free: this module is imported by `proxy.ts`, so it
 * must stay plain TypeScript — its one import is a shared constant.
 */

import { API_PREFIX } from "@acme/shared/constants/app"

/** Public pages. Static, no session, indexed. */
export const MARKETING_ROUTES = {
  home: "/",
  pricing: "/pricing",
  docs: "/docs",
} as const

export function docsPath(slug = "") {
  return slug ? `${MARKETING_ROUTES.docs}/${slug}` : MARKETING_ROUTES.docs
}

/**
 * Public as well: the Terms of Service and the Privacy Policy (scope 09).
 * Kept apart from `MARKETING_ROUTES` because each page's file under
 * `content/legal` says whether it is still a draft. Only once it is
 * published does the sitemap list it, may a search engine index it, and do
 * the footer and the auth cards link to it (`features/legal/documents.ts`).
 */
export const LEGAL_ROUTES = {
  terms: "/terms",
  privacy: "/privacy",
} as const

/**
 * Public too: the pages in the `(auth)` group, one centred card each.
 * `/sign-in` and `/sign-up` hand out a session; `/verify`, `/reset` and
 * `/invite/:token` carry an emailed token and work signed in or out.
 */
export const AUTH_ROUTES = {
  signIn: "/sign-in",
  signUp: "/sign-up",
  verify: "/verify",
  reset: "/reset",
  invite: "/invite",
} as const

/**
 * The authenticated surfaces, in the order the sidebar lists them, then the
 * pinned ones and the signed-in account's own. `components/app-nav.ts` puts
 * a label and an icon on each; it does not invent new ones. Every path here
 * is behind the session gate (`isAppPath`).
 */
export const APP_ROUTES = {
  dashboard: "/dashboard",
  projects: "/projects",
  ai: "/ai",
  chat: "/chat",
  settings: "/settings",
  account: "/account",
} as const

export type AppRoute = (typeof APP_ROUTES)[keyof typeof APP_ROUTES]

/**
 * Every page, row for row with the registry's Web routes table (ADR-006):
 * a path, with `:name` for an id segment. `lib/routes.test.ts` holds it to
 * the pages under `app/` both ways and derives `RESERVED_SLUGS` from it. A
 * new page is a row here and in the registry, in the same change.
 */
export const ROUTE_TABLE: readonly string[] = [
  "/",
  "/pricing",
  "/docs/:slug*",
  "/terms",
  "/privacy",
  "/sign-in",
  "/sign-up",
  "/verify",
  "/reset",
  "/invite/:token",
  "/dashboard",
  "/projects",
  "/projects/:projectId",
  "/projects/:projectId/settings",
  "/ai",
  "/chat",
  "/chat/:conversationId",
  "/settings",
  "/settings/members",
  "/settings/billing",
  "/settings/audit-log",
  "/settings/service-tokens",
  "/account",
  "/account/security",
  "/design-system",
]

/**
 * The top-level segments the web host answers that are no page: `api`, the
 * shared `API_PREFIX`, which `next.config.ts` rewrites to the API
 * (`/api/v1/*`). A Workspace slug could collide with one the day slugs reach
 * a URL, so `RESERVED_SLUGS` holds them after the route table's words.
 */
export const HOST_SEGMENTS: readonly string[] = [API_PREFIX]

/** Where a signed-in Member lands, from the marketing site or after sign-in. */
export const HOME_ROUTE = APP_ROUTES.dashboard

/** The Workspace's settings pages, each a tab of `/settings` (scope 02). */
export const SETTINGS_ROUTES = {
  general: APP_ROUTES.settings,
  members: "/settings/members",
  billing: "/settings/billing",
  auditLog: "/settings/audit-log",
  serviceTokens: "/settings/service-tokens",
} as const

/**
 * The signed-in account's pages (scope 01), each a tab of `/account`: the
 * Profile — name, avatar, time zone, theme — and Security — the password,
 * the linked sign-in methods, the sessions and deleting the account.
 */
export const ACCOUNT_ROUTES = {
  profile: APP_ROUTES.account,
  security: "/account/security",
} as const

/**
 * The Members page with its invite dialog open on arrival (`?invite=1`), for
 * an `admin` or above: where the command palette's "Invite a member" goes.
 * The page drops the parameter once the dialog closes.
 */
export const INVITE_MEMBERS_ROUTE = `${SETTINGS_ROUTES.members}?invite=1`

/**
 * `/verify` for a reader whose verification link turned out dead while they
 * were signed out (`?expired=1`): sign-in carries them back here as `next`,
 * and the card says the link no longer works and offers a new one, rather
 * than pointing them back at the dead one.
 */
export const VERIFY_EXPIRED_ROUTE = `${AUTH_ROUTES.verify}?expired=1`

/**
 * `/sign-in` opened by the account itself rather than by the session gate,
 * with `?left=` saying why, so the card can say so in one line (scope 01):
 * the account was deleted, or every browser was signed out. The sign-in page
 * reads the reason with `signedOutNotice()` (`features/auth/search-params.ts`).
 */
export const ACCOUNT_DELETED_ROUTE = `${AUTH_ROUTES.signIn}?left=deleted`
export const SIGNED_OUT_EVERYWHERE_ROUTE = `${AUTH_ROUTES.signIn}?left=everywhere`

/**
 * The Projects list's archived view (scope 03). `?state=` is the list's
 * state filter; the default view is the active Projects.
 */
export const ARCHIVED_PROJECTS_ROUTE = `${APP_ROUTES.projects}?state=archived`

/** The Projects list with its create dialog open on arrival. */
export const NEW_PROJECT_ROUTE = `${APP_ROUTES.projects}?create=1`

/** A Project's overview, by its `proj_` id alone (ADR-006: item routes are by id). */
export function projectPath(projectId: string): string {
  return `${APP_ROUTES.projects}/${encodeURIComponent(projectId)}`
}

/** A conversation's transcript, by its `conv_` id alone (ADR-006). */
export function conversationPath(conversationId: string): string {
  return `${APP_ROUTES.chat}/${encodeURIComponent(conversationId)}`
}

/** A Project's settings and danger zone, `/projects/:projectId/settings`. */
export function projectSettingsPath(projectId: string): string {
  return `${projectPath(projectId)}/settings`
}

/**
 * The audit log and its filters (scope 04): an event, an actor, and a window,
 * `from` inclusive and `to` exclusive. Written in one fixed order, so a link
 * is stable.
 */
export function auditLogPath(
  filters: {
    event?: string | undefined
    actor?: string | undefined
    from?: string | undefined
    to?: string | undefined
  } = {}
): string {
  const query = new URLSearchParams()
  for (const key of ["event", "actor", "from", "to"] as const) {
    const value = filters[key]
    if (value) query.set(key, value)
  }
  return withQuery(SETTINGS_ROUTES.auditLog, query)
}

function withQuery(path: string, query: URLSearchParams): string {
  // Not `query.size`, which Safari has only from 17.
  const search = query.toString()
  return search ? `${path}?${search}` : path
}

/**
 * The design-system gallery. It sits outside every route group — no shell,
 * no session gate, not an app path — and its page is `notFound()` in
 * production.
 */
export const DESIGN_SYSTEM_ROUTE = "/design-system"

/**
 * The request header `proxy.ts` records an app route's path and query in, so
 * a Server Component that finds the session gone can send the visitor to
 * sign in and back. Internal to the web server.
 */
export const PATHNAME_HEADER = "x-pathname"

const APP_PATHS: readonly AppRoute[] = Object.values(APP_ROUTES)
const AUTH_PATHS: readonly string[] = Object.values(AUTH_ROUTES)

/** A route matches its own path and everything nested under it. */
function matches(path: string, pathname: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`)
}

/** True when the path needs a signed-in Member. */
export function isAppPath(pathname: string): boolean {
  return APP_PATHS.some((path) => matches(path, pathname))
}

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.some((path) => matches(path, pathname))
}

/**
 * Everything that is neither an app surface nor an auth page — the marketing
 * site and its 404s. Defined as the complement on purpose: a new public page
 * is public the moment it exists, and only the two lists above gate anything.
 */
export function isMarketingPath(pathname: string): boolean {
  return !isAppPath(pathname) && !isAuthPath(pathname)
}

/**
 * `next` is only ever a path on this origin. A value that could name another
 * host is dropped rather than cleaned: an open redirect turns our sign-in page
 * into a credible phishing hop. So it must start with one `/` — which also
 * rules out a scheme — and not `//` or `/\`, which browsers read as a host,
 * and it may carry no control character, which browsers strip before they
 * parse (`/\t/evil.example` is `//evil.example`).
 */
export function safeNextPath(next?: string | null): string | null {
  if (!next || !next.startsWith("/")) return null
  if (next.startsWith("//") || next.startsWith("/\\")) return null
  // eslint-disable-next-line no-control-regex -- matching them is the point
  if (/[\u0000-\u001f\u007f]/.test(next)) return null
  return next
}

/**
 * Where a visitor goes once they hold a session: a safe `next`, else the
 * dashboard (scope 01). A `next` back to the two pages that hand out a
 * session would only bounce, so it counts as none.
 */
export function nextOrHome(next?: string | null): string {
  const path = safeNextPath(next)
  if (!path) return HOME_ROUTE
  const pathname = path.split(/[?#]/)[0] ?? path
  const bounces = [AUTH_ROUTES.signIn, AUTH_ROUTES.signUp].some((route) =>
    matches(route, pathname)
  )
  return bounces ? HOME_ROUTE : path
}

function withNext(route: string, next?: string | null): string {
  const path = safeNextPath(next)
  return path ? `${route}?next=${encodeURIComponent(path)}` : route
}

/**
 * Where to send a visitor who needs to sign in, carrying where they were
 * headed so they land back there afterwards.
 */
export function signInUrl(next?: string | null): string {
  return withNext(AUTH_ROUTES.signIn, next)
}

/** `/sign-up`, carrying `next` the same way `signInUrl` does. */
export function signUpUrl(next?: string | null): string {
  return withNext(AUTH_ROUTES.signUp, next)
}

/**
 * The landing page an invitation mail links to: the token is the last path
 * segment, which is why `scrubUrl` redacts everything after `/invite/` from
 * a log line — in the path, and in a `next` that carries it.
 */
export function invitePath(token: string): string {
  return `${AUTH_ROUTES.invite}/${encodeURIComponent(token)}`
}
