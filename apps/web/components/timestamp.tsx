"use client"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@acme/ui/components/tooltip"
import { Fragment, useSyncExternalStore } from "react"

import { useAccountTimeZone } from "@/hooks/use-session"

import {
  formatExactDateTime,
  formatRelativeTime,
  formatZonedDate,
  formatZonedDateTime,
  formatZonedTime,
} from "./formatters"

/** The zone never changes under a page, so there is nothing to subscribe to. */
function subscribeToNothing(): () => void {
  return () => {}
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/**
 * The zone this page shows times in: the account's chosen one
 * (`user_preferences.timezone`), or — none chosen — this browser's, which
 * only the browser knows. The server renders UTC and the browser swaps its
 * own zone in once hydrated, without a mismatch (`useSyncExternalStore`'s
 * server snapshot). Everything that says a time on one row reads it here,
 * so a label and the text beside it never name two zones.
 */
export function useDisplayZone(timeZone: string | null): string {
  return useSyncExternalStore(
    subscribeToNothing,
    () => timeZone ?? browserTimeZone(),
    () => timeZone ?? "UTC"
  )
}

const MINUTE_MS = 60_000

/** Ticks twice a minute, so a relative time moves on without a reload. */
function subscribeToMinutes(onTick: () => void): () => void {
  const timer = setInterval(onTick, MINUTE_MS / 2)
  return () => clearInterval(timer)
}

/**
 * The formatted label is a stable snapshot until its reading changes. Comparing
 * against the exact current time avoids calling an event from this minute a
 * future event. Server and hydration snapshots stay absolute, then the browser
 * supplies the relative reading; periodic ticks keep it current without a reload.
 */
function useRelativeTime(iso: string): string | null {
  return useSyncExternalStore(
    subscribeToMinutes,
    () => formatRelativeTime(iso, Date.now()),
    () => null
  )
}

export type TimestampPrecision = "date" | "minute"

export type TimestampReading = {
  /** "5 minutes ago", "in 3 hours": within a day of now, once hydrated. */
  relative: string | null
  /** "21 Sept", or "21 Sept, 09:00 BST" to the minute. */
  absolute: string
  /** What the element shows: the relative reading, else the absolute. */
  shown: string
  /** "21 Sept 2026, 09:00 BST": always there on hover and focus. */
  exact: string
}

/**
 * How a moment reads here (scope 10 § Localisation and formatting): in the
 * reader's zone — `timeZone` when given, else the account's, else the
 * browser's — relative under 24 hours and absolute beyond it, with the exact
 * value beside it. For a sentence that phrases the two readings differently;
 * `Timestamp` is the element.
 */
export function useTimestamp(
  iso: string,
  {
    timeZone,
    precision = "date",
  }: { timeZone?: string | null; precision?: TimestampPrecision } = {}
): TimestampReading {
  const account = useAccountTimeZone()
  const zone = useDisplayZone(timeZone === undefined ? account : timeZone)
  const relative = useRelativeTime(iso)
  const absolute =
    precision === "minute"
      ? formatZonedDateTime(iso, zone)
      : formatZonedDate(iso, zone)
  return {
    relative,
    absolute,
    shown: relative ?? absolute,
    exact: formatExactDateTime(iso, zone),
  }
}

/**
 * A moment's wall-clock time in the reader's zone — "09:30" — for a line
 * that already says the day or needs no day: "Email waits until 11:10".
 * Null for no moment.
 */
export function useClockTime(
  iso: string | null,
  timeZone?: string | null
): string | null {
  const account = useAccountTimeZone()
  const zone = useDisplayZone(timeZone === undefined ? account : timeZone)
  return iso ? formatZonedTime(iso, zone) : null
}

/**
 * A window as the days it covers in the reader's zone — "19 Sept – 25 Sept",
 * with the years when they differ — for a caption such as the one under the
 * report's header. `to` is exclusive, so the last day named is the one its
 * last moment falls on: a window to midnight ends the day before.
 */
export function useDayRange(
  from: string,
  to: string,
  timeZone?: string | null
): string {
  const account = useAccountTimeZone()
  const zone = useDisplayZone(timeZone === undefined ? account : timeZone)
  const last = new Date(Math.max(Date.parse(from), Date.parse(to) - 1))
  const lastIso = last.toISOString()
  if (zonedDay(from, zone).slice(0, 4) !== zonedDay(lastIso, zone).slice(0, 4))
    return `${yearDay(from, zone)} – ${yearDay(lastIso, zone)}`
  const start = formatZonedDate(from, zone)
  const end = formatZonedDate(lastIso, zone)
  return start === end ? start : `${start} – ${end}`
}

function yearDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(iso))
}

/** The calendar day `iso` falls on in `timeZone`, as `YYYY-MM-DD`. */
export function zonedDay(iso: string, timeZone: string): string {
  const parts = zonedParts(Date.parse(iso), timeZone)
  return [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-")
}

/**
 * The moment a calendar day (`YYYY-MM-DD`, a date input's value) starts in
 * `timeZone`, as an ISO timestamp: where a custom range typed in the
 * reader's zone begins, and — the day after its last — ends.
 */
export function zonedDayStart(day: string, timeZone: string): string {
  const guess = Date.parse(`${day}T00:00:00Z`)
  const first = guess - offsetAt(guess, timeZone)
  // Across a change of offset the first answer is an hour out; the offset
  // at the answer itself is the one that holds at that midnight.
  const settled = guess - offsetAt(first, timeZone)
  return new Date(settled).toISOString()
}

function zonedParts(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0)
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
    second: part("second"),
  }
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = zonedParts(instant, timeZone)
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return wall - Math.floor(instant / 1000) * 1000
}

/**
 * Every moment a screen shows (scope 10): a `<time>` reading as
 * `useTimestamp` says, which takes focus so its exact value is there on
 * focus as well as on hover. Never inside a link or a button, which would
 * nest one focusable in another; a card that links puts its time beside the
 * link.
 */
export function Timestamp({
  iso,
  timeZone,
  precision,
}: {
  iso: string
  timeZone?: string | null
  precision?: TimestampPrecision
}) {
  const { shown, exact } = useTimestamp(iso, { timeZone, precision })
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={iso}
            data-numeric
            data-slot="timestamp"
            tabIndex={0}
            className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        {shown}
      </TooltipTrigger>
      <TooltipContent>{exact}</TooltipContent>
    </Tooltip>
  )
}

/**
 * One piece of a window's words (`windowPieces`): plain text, or a moment —
 * what it shows, the `dateTime` it names, and its exact reading for hover
 * and focus.
 */
export type WindowPiece =
  | { kind: "text"; text: string }
  | { kind: "moment"; dateTime: string; shown: string; exact: string }

/**
 * A drill-down list's window in words, in `timeZone`. `from` is inclusive
 * and `to` exclusive (architecture 04), so the words never name a moment the list
 * leaves out:
 * - Both bounds on midnights: the days, the last one being the day the
 *   window's last moment falls on — "19 Sept – 25 Sept", or "22 Sept" for
 *   one day — with the years when they differ, as `useDayRange` writes a
 *   report's header.
 * - Otherwise the minutes, the zone named once: "22 Sept, 14:00 – 15:00 BST".
 * - One bound: "From 19 Sept", "Before 26 Sept, 14:30 BST".
 * Each moment's exact reading says which bound it is: "From 19 Sept 2026,
 * 00:00 BST", "Until 26 Sept 2026, 00:00 BST".
 */
export function windowPieces(
  from: string | undefined,
  to: string | undefined,
  timeZone: string
): WindowPiece[] {
  const exact = (iso: string) => formatExactDateTime(iso, timeZone)
  const text = (value: string): WindowPiece => ({ kind: "text", text: value })
  const moment = (
    iso: string,
    shown: string,
    reading: string,
    day = false
  ): WindowPiece => ({
    kind: "moment",
    dateTime: day ? zonedDay(iso, timeZone) : iso,
    shown,
    exact: reading,
  })
  const midnight = (iso: string) => isZonedMidnight(iso, timeZone)
  if (from && to) {
    const end = Date.parse(to)
    if (end > Date.parse(from) && midnight(from) && midnight(to)) {
      const last = new Date(end - 1).toISOString()
      const withYear =
        zonedDay(from, timeZone).slice(0, 4) !==
        zonedDay(last, timeZone).slice(0, 4)
      const day = (iso: string) =>
        withYear ? yearDay(iso, timeZone) : formatZonedDate(iso, timeZone)
      const first = day(from)
      const final = day(last)
      if (first === final)
        return [
          moment(from, first, `From ${exact(from)} until ${exact(to)}`, true),
        ]
      return [
        moment(from, first, `From ${exact(from)}`, true),
        text(" – "),
        moment(last, final, `Until ${exact(to)}`, true),
      ]
    }
    const withYear =
      zonedDay(from, timeZone).slice(0, 4) !==
      zonedDay(to, timeZone).slice(0, 4)
    const fromZone = zoneName(from, timeZone)
    const toZone = zoneName(to, timeZone)
    const start =
      dayAndClock(from, timeZone, withYear) +
      (fromZone === toZone ? "" : ` ${fromZone}`)
    const finish =
      zonedDay(from, timeZone) === zonedDay(to, timeZone)
        ? clock(to, timeZone)
        : dayAndClock(to, timeZone, withYear)
    return [
      moment(from, start, `From ${exact(from)}`),
      text(" – "),
      moment(to, `${finish} ${toZone}`, `Until ${exact(to)}`),
    ]
  }
  const bound = (iso: string) =>
    midnight(iso)
      ? formatZonedDate(iso, timeZone)
      : formatZonedDateTime(iso, timeZone)
  if (from)
    return [
      text("From "),
      moment(from, bound(from), `From ${exact(from)}`, midnight(from)),
    ]
  if (to)
    return [
      text("Before "),
      moment(to, bound(to), `Until ${exact(to)}`, midnight(to)),
    ]
  return []
}

/** True when `iso` is a midnight in `timeZone`, to the millisecond. */
function isZonedMidnight(iso: string, timeZone: string): boolean {
  const instant = Date.parse(iso)
  const parts = zonedParts(instant, timeZone)
  return (
    parts.hour === 0 &&
    parts.minute === 0 &&
    parts.second === 0 &&
    instant % 1000 === 0
  )
}

/** "22 Sept, 14:00", or "22 Sept 2026, 14:00" with the year. */
function dayAndClock(iso: string, timeZone: string, withYear: boolean) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" as const } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso))
}

/** "15:00". */
function clock(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso))
}

/** The zone's short name at `iso`: "BST", "GMT+5", "UTC". */
function zoneName(iso: string, timeZone: string): string {
  return (
    new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "short" })
      .formatToParts(new Date(iso))
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone
  )
}

/**
 * A drill-down list's window (`windowPieces`) in the reader's zone — the
 * account's, else the browser's — each bound a `<time>` that takes focus and
 * shows its exact reading on hover and focus, like `Timestamp`. Never inside
 * a link or a button.
 */
export function WindowRange({
  from,
  to,
  timeZone,
}: {
  from?: string | undefined
  to?: string | undefined
  timeZone?: string | null
}) {
  const account = useAccountTimeZone()
  const zone = useDisplayZone(timeZone === undefined ? account : timeZone)
  return (
    <>
      {windowPieces(from, to, zone).map((piece, index) =>
        piece.kind === "text" ? (
          <Fragment key={index}>{piece.text}</Fragment>
        ) : (
          <Tooltip key={index}>
            <TooltipTrigger
              render={
                <time
                  dateTime={piece.dateTime}
                  data-numeric
                  data-slot="timestamp"
                  tabIndex={0}
                  className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              }
            >
              {piece.shown}
            </TooltipTrigger>
            <TooltipContent>{piece.exact}</TooltipContent>
          </Tooltip>
        )
      )}
    </>
  )
}
