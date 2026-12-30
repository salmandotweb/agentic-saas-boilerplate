import { z } from "zod"

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../constants/app.js"
import { ACTOR_TYPE } from "../constants/enums.js"
import {
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
  SLUG_PATTERN,
} from "../constants/slugs.js"
import { idPattern } from "../types/ids.js"

/**
 * Primitives every other schema in this directory composes from. Keeping them
 * here means one place decides how long a name may be and what a timestamp
 * looks like, and every error message is a full sentence addressed to the
 * person who typed the value.
 */

/** A wire id for `prefix` (`proj_01j9xk3m4np6q7r8s9t0v1w2x3`). */
export function idSchema<P extends string>(prefix: P) {
  return z
    .string()
    .regex(idPattern(prefix), `Enter a valid ${prefix}_ identifier.`)
}

/** RFC 3339 with an offset, always. The API never emits a naive timestamp. */
export const timestampSchema = z.iso.datetime({ offset: true })

export const slugSchema = z
  .string()
  .min(SLUG_MIN_LENGTH, "Use at least two characters.")
  .max(SLUG_MAX_LENGTH, `Use at most ${SLUG_MAX_LENGTH} characters.`)
  .regex(
    SLUG_PATTERN,
    "Use lowercase letters, numbers and hyphens, not starting or ending with a hyphen."
  )

/** A display name: one line, shown in lists and headers. */
export const nameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(120, "Use at most 120 characters.")

/** A one-line summary under a name. */
export const summarySchema = z
  .string()
  .trim()
  .max(280, "Keep the summary under 280 characters.")

/** Long-form Markdown: a description, a prompt, a note. */
export const markdownSchema = z
  .string()
  .trim()
  .max(20_000, "Keep this under 20,000 characters.")

export const emailSchema = z
  .email("Enter a valid email address.")
  .max(254)
  .toLowerCase()

export const urlSchema = z.url("Enter a valid URL.").max(2_048)

/** Caller-supplied bag stored verbatim; never read by the domain layer. */
export const metadataSchema = z.record(z.string().max(64), z.unknown())

/**
 * Money as an integer count of cents. Never a float: a provider bills in
 * fractions of a cent, we round once when we record the charge, and every
 * total after that is exact addition. Anything that wants dollars formats
 * them at the edge it is displayed on (`formatCents` in `@acme/ui/lib/format`).
 */
export const costCentsSchema = z.int().min(0)

/** Who did a thing: a user, a service token, or the system itself. */
export const actorSchema = z.strictObject({
  type: z.enum(ACTOR_TYPE),
  /** A `usr_` or `key_` id; null only for `system`, which has no row. */
  id: z.string().nullable(),
  /** Denormalised for the audit log, which must read after the row is gone. */
  display_name: nameSchema,
})
export type Actor = z.infer<typeof actorSchema>

/**
 * A `true`/`false` query parameter as the query string carries it, read as a
 * boolean (`?include_archived=true`). Anything else is refused rather than
 * guessed at.
 */
export const queryFlagSchema = z
  .enum(["true", "false"], "Use true or false.")
  .transform((value) => value === "true")

/** An IANA `Area/Location` name: letters, then one or more `/`-parts. */
const ZONE_NAME_PATTERN = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/

/**
 * True for a zone PostgreSQL reads exactly as `Intl` does: `UTC`, or an IANA
 * `Area/Location` name the runtime knows (`Europe/Berlin`, `Etc/GMT+5`).
 * `Intl` also takes two forms PostgreSQL reads differently, so both are
 * refused: an offset (`+05:00`, `-0500`), which PostgreSQL reads as a POSIX
 * zone with the sign reversed, and a slash-less legacy name (`CET`, `EST`,
 * `IST`), which it reads from its abbreviation table as a fixed offset or
 * another country's zone. Every name `Intl.supportedValuesOf("timeZone")`
 * lists is an `Area/Location` name.
 */
export function isTimeZone(value: string): boolean {
  if (value !== "UTC" && !ZONE_NAME_PATTERN.test(value)) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** An IANA zone name, such as `Europe/Berlin` or `UTC` (`isTimeZone`). */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isTimeZone, "Choose a time zone from the list.")

/**
 * A query parameter that may repeat (`?state=a&state=b`), read as a sorted,
 * de-duplicated array whether it arrived once or several times. The sort keeps
 * a cursor bound to the set, not to the order the link wrote it in.
 */
export function repeatableEnum<
  const Values extends readonly [string, ...string[]],
>(values: Values) {
  return z
    .union([z.enum(values), z.array(z.enum(values)).max(values.length)])
    .transform((value) =>
      [...new Set(Array.isArray(value) ? value : [value])].sort()
    )
}

/** The earliest instant a window may name: the Unix epoch, 1970-01-01. */
export const WINDOW_BOUND_MIN_MS = Date.UTC(1970, 0, 1)
/** The first instant a window may no longer name: the year 10000. */
export const WINDOW_BOUND_MAX_MS = Date.UTC(10_000, 0, 1)

/**
 * True for an instant a window may name, in `[WINDOW_BOUND_MIN_MS,
 * WINDOW_BOUND_MAX_MS)`. `timestampSchema` admits the year 0000 and, with an
 * offset, an instant past 9999 in UTC, neither of which PostgreSQL reads;
 * nothing Acme records is older than 1970.
 */
export function isWindowBound(value: string): boolean {
  const at = Date.parse(value)
  return at >= WINDOW_BOUND_MIN_MS && at < WINDOW_BOUND_MAX_MS
}

/**
 * A `?from=` or `?to=` bound of a filtered list: a timestamp in the years
 * `isWindowBound` admits, refused on its own path.
 */
export const windowBoundSchema = timestampSchema.refine(
  isWindowBound,
  "Choose a date between 1970 and 9999."
)

/**
 * The window a filtered list covers: `from` inclusive, `to` exclusive, so
 * two adjacent periods never both count a row. Its bounds are `windowBoundSchema`. Refine an object carrying
 * them with `windowInOrder` and `WINDOW_ORDER_ISSUE`, last, so it stays a
 * `ZodObject`.
 */
export function windowInOrder(value: {
  from?: string | undefined
  to?: string | undefined
}): boolean {
  return (
    !value.from || !value.to || Date.parse(value.from) < Date.parse(value.to)
  )
}
export const WINDOW_ORDER_ISSUE = {
  path: ["to"],
  message: "Choose an end after the start.",
}

/**
 * Query parameters every paged endpoint accepts. The `cursor` ceiling covers
 * the longest cursor the API issues: a position can carry a 120-character
 * name, and JSON writes a control character as a six-byte `\uXXXX` escape
 * and a CJK one as three bytes, so the roster's `[role, name, id]` comes to
 * about 1,100 characters signed and base64url-encoded. A ceiling below that
 * would refuse the API's own `next_cursor` (`cursor.spec.ts`).
 */
export const pageQuerySchema = z.strictObject({
  cursor: z.string().max(2_048).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1, "Ask for at least one row.")
    .max(MAX_PAGE_SIZE, `Ask for at most ${MAX_PAGE_SIZE} rows.`)
    .default(DEFAULT_PAGE_SIZE),
})
export type PageQueryInput = z.input<typeof pageQuerySchema>
export type PageQueryParsed = z.infer<typeof pageQuerySchema>

/**
 * Wraps any schema in the single-resource envelope the API returns,
 * `{ data: … }` (`Envelope<T>`), so a client unwraps one resource the same
 * way it unwraps a page.
 */
export function envelopeSchema<Schema extends z.ZodType>(item: Schema) {
  return z.strictObject({ data: item })
}

/** Wraps any schema in the keyset page envelope the API returns. */
export function cursorPageSchema<Schema extends z.ZodType>(item: Schema) {
  return z.strictObject({
    data: z.array(item),
    next_cursor: z.string().nullable(),
    has_more: z.boolean(),
    total_count: z.number().int().nonnegative().optional(),
  })
}
