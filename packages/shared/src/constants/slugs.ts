/**
 * Slugs: lowercase `[a-z0-9-]{2,48}` without a leading or trailing hyphen,
 * derived from display names and unique per parent (workspace slugs globally,
 * project slugs per workspace).
 * Renamable; old slugs are not kept.
 */

export const SLUG_MIN_LENGTH = 2
export const SLUG_MAX_LENGTH = 48
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/

/**
 * The one reserved list for Workspace slugs: every top-level segment of the
 * web's route table and of its marketing routes, then the segments the web
 * host serves that are no page — `api`, the `API_PREFIX` it rewrites to the
 * API. A slug is a display identity and never a path segment (ADR-006), so
 * nothing shadows a page today; the list keeps a redirect layer in front of
 * the flat routes possible.
 *
 * `apps/web/lib/routes.test.ts` derives it from `lib/routes.ts` and fails
 * when a route's first segment is missing here or a word here names neither
 * a route nor a host segment. The API refuses one on create and on rename
 * with `409 conflict`; the request schemas do not, so every reserved slug
 * gets the same answer.
 */
export const RESERVED_SLUGS = [
  "pricing",
  "docs",
  "terms",
  "privacy",
  "sign-in",
  "sign-up",
  "verify",
  "reset",
  "invite",
  "dashboard",
  "projects",
  "ai",
  "chat",
  "settings",
  "account",
  "design-system",
  "api",
] as const

/** True for a slug no Workspace may take (`RESERVED_SLUGS`). */
export function isReservedSlug(slug: string): boolean {
  return (RESERVED_SLUGS as readonly string[]).includes(slug)
}

/**
 * The words no Project may take as its slug, `settings` and `new` (registry
 * § Web routes). Like a Workspace's, a Project slug is a display identity,
 * never a path segment (ADR-006): a Project's routes are by its id.
 */
export const RESERVED_PROJECT_SLUGS = ["settings", "new"] as const

export function isValidSlug(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= SLUG_MIN_LENGTH &&
    value.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(value)
  )
}

/**
 * Derives a slug from a display name: diacritics stripped, apostrophes
 * dropped (`Ada's team` -> `adas-team`), everything else non-alphanumeric
 * collapsed to one hyphen, trimmed to the length limit. Returns `fallback`
 * when nothing usable remains (`fallback` must itself be a valid slug).
 */
export function slugify(name: string, fallback = "untitled"): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, "")
  return isValidSlug(slug) ? slug : fallback
}

/** `base-suffix`, trimming `base` so the whole slug stays within the limit. */
export function withSuffix(base: string, suffix: string): string {
  const room = SLUG_MAX_LENGTH - suffix.length - 1
  const head = base.slice(0, room).replace(/-+$/g, "")
  return `${head}-${suffix}`
}
