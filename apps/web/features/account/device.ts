/**
 * What the sessions list says a session was signed in from (scope 01): the
 * browser and the operating system, read from the user agent the API kept
 * at sign-in — "Firefox on macOS". Deliberately coarse: enough to tell a
 * laptop from a phone and to spot one you do not recognise, never a
 * fingerprint. The reading is the web's alone; the API stores the header as
 * it came.
 */

type Rule = readonly [label: string, test: RegExp]

/** Order matters: Edge and Opera also say Chrome, and Chrome says Safari. */
const BROWSERS: readonly Rule[] = [
  ["Edge", /Edg(?:e|A|iOS)?\//],
  ["Opera", /OPR\/|Opera/],
  ["Firefox", /Firefox\/|FxiOS\//],
  ["Chrome", /CriOS\/|Chrome\//],
  ["Safari", /Version\/[\d.]+.*Safari\//],
]

/** iOS before macOS (an iPad can say Macintosh), Android before Linux. */
const SYSTEMS: readonly Rule[] = [
  ["iOS", /iPhone|iPad|iPod/],
  ["Android", /Android/],
  ["Windows", /Windows/],
  ["ChromeOS", /CrOS/],
  ["macOS", /Mac OS X|Macintosh/],
  ["Linux", /Linux/],
]

function first(rules: readonly Rule[], userAgent: string): string | null {
  return rules.find(([, test]) => test.test(userAgent))?.[0] ?? null
}

/** "Firefox on macOS"; the browser or the system alone; else the header, cut short. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return "Unknown device"
  const browser = first(BROWSERS, userAgent)
  const system = first(SYSTEMS, userAgent)
  if (browser && system) return `${browser} on ${system}`
  if (browser ?? system) return (browser ?? system)!
  return userAgent.length > 40 ? `${userAgent.slice(0, 40)}…` : userAgent
}

/** A phone or a tablet, for the row's icon. */
export function isMobileDevice(userAgent: string | null): boolean {
  return userAgent !== null && /Mobi|Android|iPhone|iPad|iPod/.test(userAgent)
}
