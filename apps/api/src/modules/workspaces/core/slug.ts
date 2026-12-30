import { randomBytes } from "node:crypto"

import {
  isReservedSlug,
  RESERVED_PROJECT_SLUGS,
} from "@acme/shared/constants/slugs"

/**
 * Slugs for Workspaces and Projects.
 *
 * A slug is a display identity — the switcher, invitations and exports show
 * it — and never a path segment (ADR-006): routes are flat and address an
 * item by its id. One implementation still, because two would give two
 * answers to "is this taken?". Pure, so the rules can be asserted rather
 * than discovered.
 */

export const SLUG_MIN_LENGTH = 2
export const SLUG_MAX_LENGTH = 48
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * A Workspace may not take a word in the shared `RESERVED_SLUGS` — the web's
 * route table and marketing routes, top-level segment by segment, and `api`,
 * the prefix the web host rewrites to this API, which
 * `apps/web/lib/routes.test.ts` derives — so a slug can one day become a
 * path segment without colliding with a page. The service answers one with `409 conflict`.
 */
export function isReservedWorkspaceSlug(slug: string): boolean {
  return isReservedSlug(slug)
}

const RESERVED_PROJECT: ReadonlySet<string> = new Set(RESERVED_PROJECT_SLUGS)

/** `RESERVED_PROJECT_SLUGS` from the shared package: `settings` and `new`. */
export function isReservedProjectSlug(slug: string): boolean {
  return RESERVED_PROJECT.has(slug)
}

export function isValidSlug(slug: string): boolean {
  return (
    slug.length >= SLUG_MIN_LENGTH &&
    slug.length <= SLUG_MAX_LENGTH &&
    SLUG_PATTERN.test(slug)
  )
}

/**
 * Derives a slug from a display name. Accented Latin folds to ASCII rather
 * than dropping out, so "Café Ops" becomes `cafe-ops` and not `caf-ops`,
 * and an apostrophe joins its word, as the shared `slugify` the web previews
 * with does: "Ada's workspace" is `adas-workspace`, not `ada-s-workspace`.
 * Returns `""` when nothing usable survives; callers pad it.
 */
export function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, "")
}

/** Random tries after the numbered ones, before giving up. */
const RANDOM_TAIL_ATTEMPTS = 10

/** Six hex characters: sixteen million tails, from `node:crypto`. */
function randomTail(): string {
  return randomBytes(3).toString("hex")
}

/**
 * The longest a tail `uniqueSlug` adds can be (`-` and six characters), so a
 * caller can load only the slugs sharing the rest of `base`.
 */
export const SLUG_TAIL_ROOM = 7

/**
 * Finds a free slug near `base`, appending `-2`, `-3`, … while staying
 * inside `SLUG_MAX_LENGTH`. `taken` is the set already in use — the caller
 * loads it from the database inside the same transaction as the insert, and
 * the unique index is still the thing that decides.
 *
 * Past `limit` numbered tries it takes a random tail instead. Sign-up names a
 * Workspace after its owner's first name, so a common name runs
 * out of numbers — the hundred-and-first John must still get a Workspace —
 * and a Workspace slug is a display identity, never a path segment
 * (ADR-006), so it only has to be unique, not guessable.
 */
export function uniqueSlug(
  base: string,
  taken: ReadonlySet<string>,
  limit = 100,
  tail: () => string = randomTail
): string {
  const root = base.length >= SLUG_MIN_LENGTH ? base : `${base}-workspace`
  if (!taken.has(root)) return root

  // A cut that lands just after a hyphen would leave `--` before the tail,
  // which is not a slug; the cut drops its trailing hyphens first.
  const withTail = (suffix: string) =>
    `${root.slice(0, SLUG_MAX_LENGTH - suffix.length - 1).replace(/-+$/, "")}-${suffix}`
  for (let suffix = 2; suffix <= limit; suffix += 1) {
    const candidate = withTail(String(suffix))
    if (!taken.has(candidate)) return candidate
  }
  for (let attempt = 0; attempt < RANDOM_TAIL_ATTEMPTS; attempt += 1) {
    const candidate = withTail(tail())
    if (!taken.has(candidate)) return candidate
  }
  throw new Error(`No free slug near "${root}"`)
}
