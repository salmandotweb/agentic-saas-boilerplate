import type { SessionEnvelope } from "@acme/shared"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { verifiedSessionFixture } from "@/features/auth/fixtures"
import { SessionProvider } from "@/hooks/use-session"

import { formatRelativeTime } from "./formatters"
import { Timestamp } from "./timestamp"

/**
 * Scope 10 § Localisation and formatting, for every time a screen
 * shows: in the User's zone — `user_preferences.timezone` when set, else the
 * browser's — relative under 24 hours and absolute beyond it, with the
 * absolute value always there on hover and focus.
 */

const NOW = new Date("2026-09-25T12:00:00.000Z")
const HOUR = 3_600_000

function isoAgo(ms: number): string {
  return new Date(NOW.getTime() - ms).toISOString()
}

function time(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-slot="timestamp"]')!
}

beforeEach(() => {
  // Date alone, so the tooltip's own timers still run.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("formatRelativeTime", () => {
  it("reads a moment within a day of now, either way, in whole units", () => {
    const now = NOW.getTime()
    expect(formatRelativeTime(isoAgo(20_000), now)).toBe("just now")
    expect(formatRelativeTime(isoAgo(-20_000), now)).toBe("in under a minute")
    expect(formatRelativeTime(isoAgo(5 * 60_000 + 59_000), now)).toBe(
      "5 minutes ago"
    )
    expect(formatRelativeTime(isoAgo(HOUR), now)).toBe("1 hour ago")
    expect(formatRelativeTime(isoAgo(-3.5 * HOUR), now)).toBe("in 3 hours")
    expect(formatRelativeTime(isoAgo(23 * HOUR + 59 * 60_000), now)).toBe(
      "23 hours ago"
    )
  })

  it("has nothing to say a day or more away, where the date is clearer", () => {
    const now = NOW.getTime()
    expect(formatRelativeTime(isoAgo(24 * HOUR), now)).toBeNull()
    expect(formatRelativeTime(isoAgo(-30 * HOUR), now)).toBeNull()
    expect(formatRelativeTime("not a date", now)).toBeNull()
  })
})

describe("Timestamp", () => {
  it("calls a newly saved event just now even late in the current minute", () => {
    vi.setSystemTime(new Date("2026-09-25T12:00:48.000Z"))
    render(<Timestamp iso="2026-09-25T12:00:47.000Z" />)
    expect(time()).toHaveTextContent("just now")
  })

  it("keeps genuine near-future events distinct from newly saved ones", () => {
    vi.setSystemTime(new Date("2026-09-25T12:00:48.000Z"))
    render(<Timestamp iso="2026-09-25T12:01:08.000Z" />)
    expect(time()).toHaveTextContent("in under a minute")
  })
  it("is relative under 24 hours, with the time it names in the markup", () => {
    const iso = isoAgo(3 * HOUR)
    render(<Timestamp iso={iso} timeZone="Europe/London" />)

    expect(time()).toHaveTextContent("3 hours ago")
    expect(time().tagName).toBe("TIME")
    expect(time()).toHaveAttribute("datetime", iso)
    expect(time()).toHaveAttribute("data-numeric")
  })

  it("is absolute beyond 24 hours, in the zone it is given", () => {
    // 23:30 UTC on the 21st is the 22nd in Tokyo.
    render(<Timestamp iso="2026-09-21T23:30:00.000Z" timeZone="Asia/Tokyo" />)
    expect(time()).toHaveTextContent(/^22 Sept?$/)
  })

  it("takes the account's zone from the session, when it chose one", () => {
    const session: SessionEnvelope = {
      ...verifiedSessionFixture,
      preferences: {
        ...verifiedSessionFixture.preferences,
        timezone: "Asia/Tokyo",
      },
    }
    render(
      <SessionProvider session={session}>
        <Timestamp iso="2026-09-21T23:30:00.000Z" />
      </SessionProvider>
    )
    expect(time()).toHaveTextContent(/^22 Sept?$/)
  })

  it("takes this browser's zone when the account chose none", () => {
    const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions
    vi.spyOn(
      Intl.DateTimeFormat.prototype,
      "resolvedOptions"
    ).mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone: "America/New_York" }
    })
    // 02:00 UTC on the 21st is still the 20th in New York.
    render(<Timestamp iso="2026-09-21T02:00:00.000Z" timeZone={null} />)
    expect(time()).toHaveTextContent(/^20 Sept?$/)
  })

  it("renders the absolute reading on the server, which knows no now and no zone, so hydration agrees", () => {
    const html = renderToString(
      <Timestamp iso={isoAgo(3 * HOUR)} timeZone={null} />
    )
    expect(html).toMatch(/>25 Sept?</)
    expect(html).not.toContain("ago")
  })

  it("shows its exact value, year and zone named, on focus", async () => {
    render(<Timestamp iso={isoAgo(3 * HOUR)} timeZone="Europe/London" />)

    expect(time()).toHaveAttribute("tabindex", "0")
    act(() => time().focus())

    expect(
      await screen.findByText(/^25 Sept? 2026, 10:00 (BST|GMT\+1)$/)
    ).toBeInTheDocument()
  })

  it("shows its exact value on hover too", async () => {
    render(
      <Timestamp iso="2026-09-21T08:42:00.000Z" timeZone="Europe/London" />
    )

    fireEvent.pointerEnter(time(), { pointerType: "mouse" })
    fireEvent.mouseEnter(time())
    fireEvent.pointerMove(time(), { pointerType: "mouse" })
    fireEvent.mouseMove(time())

    expect(
      await screen.findByText(
        /^21 Sept? 2026, 09:42 (BST|GMT\+1)$/,
        {},
        { timeout: 3_000 }
      )
    ).toBeInTheDocument()
  })

  it("reads to the minute, zone named, where a screen asks", () => {
    render(
      <Timestamp
        iso="2026-09-21T15:12:00.000Z"
        timeZone="Europe/London"
        precision="minute"
      />
    )
    expect(time()).toHaveTextContent(/^21 Sept?, 16:12 (BST|GMT\+1)$/)
  })
})
