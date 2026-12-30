/**
 * Display formatting for the dashboard — spend, token counts, durations and
 * deltas, wherever a plan, a project or an AI generation puts a figure on
 * screen.
 *
 * Two rules keep these predictable:
 *   1. The locale is always explicit (default "en-US"), never the host's, so a
 *      server render and the client hydration agree on the same string.
 *   2. A value that is not a finite number renders as `EMPTY_VALUE`, never as
 *      "NaN" or "$NaN" — a missing metric is a dash in the UI.
 */

const DEFAULT_LOCALE = "en-US"
const DEFAULT_CURRENCY = "USD"

/** Rendered in place of a metric that is missing, infinite or not a number. */
export const EMPTY_VALUE = "—"

export type FormatOptions = {
  /** BCP 47 tag. Explicit so server and client renders never disagree. */
  locale?: string
}

/**
 * Counts on cards and chart axes: 842 → "842", 12_400 → "12.4K".
 * Below 1000 the value is rounded to a whole number — these are counts.
 */
export function formatCompactNumber(
  value: number,
  options: FormatOptions & { maximumFractionDigits?: number } = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const { locale = DEFAULT_LOCALE, maximumFractionDigits = 1 } = options
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    compactDisplay: "short",
    maximumFractionDigits: Math.abs(value) < 1000 ? 0 : maximumFractionDigits,
  }).format(value)
}

/**
 * Money in MAJOR units (dollars, not cents): 2462.75 → "$2,462.75".
 * `compact` gives the headline treatment instead: 2462.75 → "$2.5K".
 * Raise `maximumFractionDigits` for per-token pricing ("$0.0012").
 *
 * Use this only for a value that is genuinely dollars — a plan price, a
 * monthly spend total, a per-token rate. Money the domain stores is an
 * integer count of cents (`cost_cents`), and that goes through `formatCents`
 * below rather than being divided by 100 at the call site.
 */
export function formatCurrency(
  value: number,
  options: FormatOptions & {
    currency?: string
    compact?: boolean
    maximumFractionDigits?: number
  } = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const {
    locale = DEFAULT_LOCALE,
    currency = DEFAULT_CURRENCY,
    compact = false,
    maximumFractionDigits = compact ? 1 : 2,
  } = options
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    notation: compact ? "compact" : "standard",
    minimumFractionDigits: compact ? 0 : Math.min(2, maximumFractionDigits),
    maximumFractionDigits,
  }).format(value)
}

/**
 * Money in MINOR units — an integer count of cents: 84 → "$0.84",
 * 612 → "$6.12", 250_000 → "$2,500.00". `compact` gives "$2.5K".
 *
 * This is the pair to `formatCurrency`, and the only difference is the unit
 * of the argument. Money in the domain is an integer number of cents and
 * never a float (`costCentsSchema` in `@acme/shared`), because a float
 * cannot hold a cent exactly and a rounding error in a spend figure is a bug
 * a reviewer cannot see. Cents go through
 * here; dollars go through `formatCurrency`. The conversion happens exactly
 * once, at this edge, so no caller divides by 100 by hand.
 *
 * `EMPTY_VALUE` still stands in for a value that is not a finite number.
 */
export function formatCents(
  cents: number,
  options: FormatOptions & {
    currency?: string
    compact?: boolean
    maximumFractionDigits?: number
  } = {}
): string {
  if (!Number.isFinite(cents)) return EMPTY_VALUE
  return formatCurrency(cents / 100, options)
}

/**
 * A RATIO, not a number of percent: 0.186 → "18.6%".
 * For a delta chip pass `signDisplay: "exceptZero"` → "+18.6%".
 */
export function formatPercent(
  value: number,
  options: FormatOptions & {
    maximumFractionDigits?: number
    signDisplay?: Intl.NumberFormatOptions["signDisplay"]
  } = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const {
    locale = DEFAULT_LOCALE,
    maximumFractionDigits = 1,
    signDisplay = "auto",
  } = options
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits,
    signDisplay,
  }).format(value)
}

/**
 * A whole count at full precision, grouped: 2000 → "2,000", 3 → "3". For a
 * figure a reader compares exactly — a plan's seats and projects — where
 * `formatCompactNumber`'s "2K" would round it. A fraction is
 * rounded to the nearest whole, since these are counts.
 */
export function formatCount(
  value: number,
  options: FormatOptions = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const { locale = DEFAULT_LOCALE } = options
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
    value
  )
}

/**
 * A plain decimal to a fixed number of places: 4.5236 → "4.52". For a figure
 * that is neither money, a count nor a percentage — a contrast ratio in the
 * design-system gallery — so no screen reaches for `toFixed` instead.
 */
export function formatDecimal(
  value: number,
  options: FormatOptions & { fractionDigits?: number } = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const { locale = DEFAULT_LOCALE, fractionDigits = 2 } = options
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value)
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const DURATION_UNITS = [
  ["d", DAY],
  ["h", HOUR],
  ["m", MINUTE],
  ["s", SECOND],
] as const

/**
 * Elapsed milliseconds as the two largest non-zero units:
 *   9_900_000 → "2h 45m" · 90_000 → "1m 30s" · 820 → "820ms"
 *
 * A zero trailing unit is dropped ("2h", not "2h 0m"). Unit suffixes are
 * deliberately not localised: they are metadata, not prose.
 */
export function formatDuration(
  ms: number,
  options: { unitCount?: 1 | 2 } = {}
): string {
  if (!Number.isFinite(ms)) return EMPTY_VALUE
  const { unitCount = 2 } = options
  const sign = ms < 0 ? "-" : ""
  const total = Math.abs(Math.round(ms))

  if (total < SECOND) return `${sign}${total}ms`

  const parts: string[] = []
  let rest = total
  for (const [unit, size] of DURATION_UNITS) {
    const amount = Math.floor(rest / size)
    rest -= amount * size
    if (amount > 0) parts.push(`${amount}${unit}`)
    if (parts.length === unitCount) break
  }

  return `${sign}${parts.join(" ")}`
}

/**
 * Token usage on an AI generation: 1_240_000 → "1.24M".
 * `unit: true` gives the standalone reading — "1.24M tokens".
 */
export function formatTokens(
  value: number,
  options: FormatOptions & { unit?: boolean } = {}
): string {
  if (!Number.isFinite(value)) return EMPTY_VALUE
  const { locale = DEFAULT_LOCALE, unit = false } = options
  const amount = formatCompactNumber(value, {
    locale,
    maximumFractionDigits: 2,
  })
  if (!unit) return amount
  return `${amount} ${Math.abs(value) === 1 ? "token" : "tokens"}`
}
