import type { Theme } from "@acme/shared/constants/enums"
import type { UpdateUser } from "@acme/shared/schemas"

import { rateLimited } from "@/features/auth/form-errors"
import { formFailure } from "@/features/auth/problem"
import { isApiError } from "@/lib/api"

/**
 * The account forms' pure half (scope 01): what a save sends, and where a
 * refusal is said. Each save sends only what changed, so an untouched field
 * is never written back over a change made in another tab.
 */

export type ProfileField = "name" | "avatar_url"
export type ProfileValues = { name: string; avatarUrl: string }
export type ProfilePatch = Pick<UpdateUser, "name" | "avatar_url">

/** The profile as the form edits it: an absent avatar is an empty field. */
export function profileValues(user: {
  name: string
  avatar_url: string | null
}): ProfileValues {
  return { name: user.name, avatarUrl: user.avatar_url ?? "" }
}

/** `PATCH /auth/me`'s profile half: the changed fields, trimmed; "" clears the avatar. */
export function profilePatch(
  saved: ProfileValues,
  values: ProfileValues
): ProfilePatch {
  const patch: ProfilePatch = {}
  const name = values.name.trim()
  const avatarUrl = values.avatarUrl.trim()
  if (name !== saved.name) patch.name = name
  if (avatarUrl !== saved.avatarUrl) {
    patch.avatar_url = avatarUrl === "" ? null : avatarUrl
  }
  return patch
}

/**
 * The time zone select's value for "the browser's own" — `null` in
 * `user_preferences.timezone`, which a select cannot hold. Not an IANA name,
 * so it can never collide with one.
 */
export const BROWSER_TIME_ZONE = "browser"

export type PreferencesValues = { timezone: string; theme: Theme }

export function preferencesValues(preferences: {
  timezone: string | null
  theme: Theme
}): PreferencesValues {
  return {
    timezone: preferences.timezone ?? BROWSER_TIME_ZONE,
    theme: preferences.theme,
  }
}

/** `PATCH /auth/me/preferences`: the time zone and theme that changed. */
export function preferencesPatch(
  saved: PreferencesValues,
  values: PreferencesValues
): { timezone?: string | null; theme?: Theme } {
  const patch: { timezone?: string | null; theme?: Theme } = {}
  if (values.timezone !== saved.timezone) {
    patch.timezone =
      values.timezone === BROWSER_TIME_ZONE ? null : values.timezone
  }
  if (values.theme !== saved.theme) patch.theme = values.theme
  return patch
}

/**
 * The zones the select offers: the runtime's IANA list, sorted, keeping a
 * saved zone the list lacks (an alias an older runtime knew) so it is never
 * dropped by a save that did not touch it.
 */
export function timeZoneOptions(
  zones: readonly string[],
  saved: string | null
): string[] {
  const listed = new Set(zones)
  if (saved !== null) listed.add(saved)
  return [...listed].sort((a, b) => a.localeCompare(b))
}

/**
 * A zone's distance from UTC at `at`, as the select names it: "GMT+01:00",
 * "GMT-03:00", "GMT" at none. Empty for a name this runtime does not know
 * (a saved alias `timeZoneOptions` kept), which is then shown bare. ICU
 * releases disagree on how zero reads — "GMT" or "GMT+00:00" — so zero is
 * written "GMT" whichever this runtime ships.
 */
export function timeZoneOffset(zone: string, at: Date): string {
  try {
    const offset =
      new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        timeZoneName: "longOffset",
      })
        .formatToParts(at)
        .find((part) => part.type === "timeZoneName")?.value ?? ""
    return offset === "GMT+00:00" || offset === "GMT-00:00" ? "GMT" : offset
  } catch {
    return ""
  }
}

/**
 * "America/Argentina/Buenos_Aires" as a person reads it, and — given the
 * moment — with its offset then, so a zone can be found by the hours it
 * keeps: "America / Argentina / Buenos Aires (GMT-03:00)".
 */
export function timeZoneLabel(zone: string, at?: Date): string {
  const name = zone.replaceAll("_", " ").replaceAll("/", " / ")
  const offset = at ? timeZoneOffset(zone, at) : ""
  return offset ? `${name} (${offset})` : name
}

export type PasswordField = "current_password" | "password"

/**
 * What goes above the password form: a lockout's wait (ten wrong current
 * passwords lock the address as ten failed sign-ins do), else anything that
 * is not about one of its two fields.
 */
export function passwordFailure(error: unknown): string | null {
  if (isApiError(error, "rate_limited")) return rateLimited(error)
  return formFailure(error, ["current_password", "password"])
}

/** What goes above the profile form: a refusal that names neither field. */
export function profileFailure(error: unknown): string | null {
  return formFailure(error, ["name", "avatar_url"])
}
