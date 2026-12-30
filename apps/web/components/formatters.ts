/**
 * The app's own display helpers — the ones `@acme/ui/lib/format` does not
 * cover. Money, percentages and token counts come from there and are NOT
 * re-exported here: one import path each, or two screens end up disagreeing
 * about what "$2.5K" means.
 *
 * Dates take an explicit locale on purpose: these strings are rendered on the
 * server and hydrated in the browser, so a host-dependent format would
 * mismatch. A moment a reader sees goes through `Timestamp`
 * (`components/timestamp.tsx`), which shows it in their zone, relative under
 * a day once hydrated, with the exact value on hover and focus (scope 10 §
 * Localisation and formatting); the zoned formatters below are its parts.
 */
/**
 * A moment in a zone the reader chose (`user_preferences.timezone`), with the
 * zone named — "23 Sept, 09:00 BST" — so an account page shows its times as
 * its owner reads them. With no zone chosen, UTC, named too: the server
 * cannot know the browser's zone, and a named zone is never mistaken.
 */
export function formatZonedDateTime(
  iso: string,
  timeZone: string | null
): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timeZone ?? "UTC",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).format(new Date(iso))
}

/** A day in `timeZone`: "21 Sept". */
export function formatZonedDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
  }).format(new Date(iso))
}

/** A wall-clock time in `timeZone`, on a 24-hour clock: "09:30". */
export function formatZonedTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso))
}

/**
 * The whole moment in `timeZone`, year and zone named — "21 Sept 2026, 09:00
 * BST" — for when a shorter reading ("3 hours ago", "21 Sept") is on screen
 * and a reader asks for the exact one.
 */
export function formatExactDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).format(new Date(iso))
}

/**
 * A calendar day, "30 December 2026", from its `YYYY-MM-DD`: the day a
 * document was last updated. A day is not a moment: it carries no time and no
 * zone, so it is read and shown as UTC and is the same day for every reader.
 * A moment still goes through `Timestamp`.
 */
export function formatCalendarDate(day: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00Z`))
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** Scope 10: relative under 24 hours, absolute beyond it. */
export const RELATIVE_WITHIN_MS = 24 * HOUR_MS

const RELATIVE = new Intl.RelativeTimeFormat("en-GB", { numeric: "always" })

/**
 * How long before or after `now` a moment is — "just now", "5 minutes ago",
 * "in 3 hours" — while it is within a day of it; `null` beyond, where the
 * date says more. Whole units, rounded towards `now`.
 */
export function formatRelativeTime(iso: string, now: number): string | null {
  const delta = new Date(iso).getTime() - now
  const distance = Math.abs(delta)
  if (!Number.isFinite(delta) || distance >= RELATIVE_WITHIN_MS) return null
  if (distance < MINUTE_MS) return delta <= 0 ? "just now" : "in under a minute"
  const [amount, unit] =
    distance < HOUR_MS
      ? [Math.floor(distance / MINUTE_MS), "minute" as const]
      : [Math.floor(distance / HOUR_MS), "hour" as const]
  return RELATIVE.format(delta < 0 ? -amount : amount, unit)
}

/** `on_hold` reads badly in a UI. Title-case the state unions. */
export function humanizeState(state: string): string {
  const spaced = state.replace(/_/g, " ")
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}
