/**
 * How a mail says a moment and a length of time, written once: a mail does
 * not know its reader's time zone, so a moment is its day in UTC, with no
 * hour to be wrong about, and the length beside it is the part that is exact.
 */

const UTC_DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})

/** "2 October" for an ISO 8601 moment: its day in UTC. */
export function utcDay(iso: string): string {
  return UTC_DAY.format(new Date(iso))
}

/** "7 days", "1 hour": a whole count with its unit. */
export function span(count: number, unit: "day" | "hour"): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}
