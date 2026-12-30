import { accountSessionSchema } from "@acme/shared/schemas"
import { fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { formatZonedDateTime } from "@/components/formatters"

import {
  accountSessionFixtures,
  currentSessionFixture,
  otherSessionFixtures,
} from "../fixtures"
import {
  SIGN_OUT_EVERYWHERE_CONSEQUENCE,
  type SessionsActions,
  SessionsList,
  type SessionsListState,
} from "./sessions-list"

function actions(overrides: Partial<SessionsActions> = {}): SessionsActions {
  return {
    revokingId: null,
    errors: {},
    onRevoke: vi.fn(),
    onSignOutHere: vi.fn(),
    signingOutHere: false,
    onSignOutEverywhere: vi.fn(() => Promise.resolve()),
    signingOutEverywhere: false,
    everywhereFailure: null,
    onEverywhereClosed: vi.fn(),
    onRetry: vi.fn(),
    ...overrides,
  }
}

function list(state: SessionsListState, all: SessionsActions): ReactElement {
  return (
    <SessionsList
      state={state}
      timeZone="Europe/London"
      passwordHref="#password"
      actions={all}
    />
  )
}

function renderList(
  state: SessionsListState,
  given: Partial<SessionsActions> = {}
) {
  const all = actions(given)
  render(list(state, all))
  return all
}

/** Each session's row, in the order the list shows them. */
function rows(): HTMLElement[] {
  return within(
    screen.getByRole("list", { name: "Signed-in browsers" })
  ).getAllByRole("listitem")
}

const READY: SessionsListState = {
  status: "ready",
  // Newest first, as the API lists them; this browser is not the newest.
  sessions: [
    otherSessionFixtures[0]!,
    currentSessionFixture,
    otherSessionFixtures[1]!,
  ],
}

describe("SessionsList", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("reads as GET /auth/sessions sends it", () => {
    for (const session of accountSessionFixtures) {
      expect(accountSessionSchema.parse(session)).toEqual(session)
    }
  })

  it("lists each session with its device and browser, IP address and last use, this browser first and marked", () => {
    renderList(READY)

    const listed = rows()
    expect(listed.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Firefox on macOS"),
      expect.stringContaining("Chrome on Windows"),
      expect.stringContaining("Safari on iOS"),
    ])
    expect(within(listed[0]!).getByText("This browser")).toBeInTheDocument()
    expect(
      within(listed[1]!).queryByText("This browser")
    ).not.toBeInTheDocument()
    // Each fact is named where it is shown: a row is read, not decoded.
    const facts = (row: HTMLElement) =>
      [...row.querySelectorAll("dt")].map((term) => term.textContent)
    expect(facts(listed[1]!)).toEqual([
      "IP address",
      "Last active",
      "Signed in",
    ])
    expect(within(listed[1]!).getByText("198.51.100.24")).toBeInTheDocument()
    // Last used, in the account's zone and named: 15:12 UTC is 16:12 BST.
    expect(within(listed[1]!).getByText(/16:12/)).toBeInTheDocument()
    const time = within(listed[1]!).getAllByText(/BST/)[0]!
    expect(time.closest("time")).toHaveAttribute("data-numeric")
    expect(within(listed[0]!).getByText("Now")).toBeInTheDocument()
  })

  it("stacks each session as a row, never a table that scrolls sideways on a phone", () => {
    renderList(READY)

    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    // An IPv6 address wraps inside its row rather than widening it.
    expect(screen.getByText("2001:db8::4f")).toHaveClass("break-all")
  })

  it("names a row's sign-in time in the zone the row shows it in, with no zone chosen", () => {
    // No zone on the account, and a browser in Berlin: both say CEST.
    const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions
    vi.spyOn(
      Intl.DateTimeFormat.prototype,
      "resolvedOptions"
    ).mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone: "Europe/Berlin" }
    })
    render(
      <SessionsList
        state={READY}
        timeZone={null}
        passwordHref="#password"
        actions={actions()}
      />
    )

    const chrome = otherSessionFixtures[0]!
    const berlin = formatZonedDateTime(chrome.created_at, "Europe/Berlin")
    expect(berlin).toMatch(/11:30/)
    const button = screen.getByRole("button", {
      name: `Sign out Chrome on Windows, signed in ${berlin}`,
    })
    const row = button.closest("li")!
    expect(
      row.querySelector(`time[datetime="${chrome.created_at}"]`)
    ).toHaveTextContent(berlin)
  })

  it("signs another browser out from its row, and this one through sign-out, saying which is which", () => {
    const given = renderList(READY)

    fireEvent.click(
      screen.getByRole("button", { name: /^Sign out Chrome on Windows/ })
    )
    expect(given.onRevoke).toHaveBeenCalledWith(otherSessionFixtures[0])

    fireEvent.click(screen.getByRole("button", { name: "Sign out here" }))
    expect(given.onSignOutHere).toHaveBeenCalledOnce()
    expect(given.onRevoke).toHaveBeenCalledOnce()
  })

  it("says which browser it signed out, and hands focus to the row that took its place", () => {
    const [chrome, phone] = otherSessionFixtures
    const given = actions()
    const { rerender } = render(list(READY, given))
    expect(screen.getByRole("status")).toBeEmptyDOMElement()

    fireEvent.click(
      screen.getByRole("button", { name: /^Sign out Chrome on Windows/ })
    )
    // The list is read again, without it, and the sign-out has landed.
    rerender(
      list(
        { status: "ready", sessions: [currentSessionFixture, phone!] },
        {
          ...given,
          signedOut: {
            sessionId: chrome!.id,
            message: "Signed out Chrome on Windows.",
          },
        }
      )
    )

    expect(screen.getByRole("status")).toHaveTextContent(
      "Signed out Chrome on Windows."
    )
    expect(
      screen.getByRole("button", { name: /^Sign out Safari on iOS/ })
    ).toHaveFocus()
  })

  it("gives focus to the sentence once the last other browser is signed out", () => {
    const phone = otherSessionFixtures[1]!
    const given = actions()
    const { rerender } = render(
      list({ status: "ready", sessions: [currentSessionFixture, phone] }, given)
    )

    fireEvent.click(
      screen.getByRole("button", { name: /^Sign out Safari on iOS/ })
    )
    rerender(
      list(
        { status: "ready", sessions: [currentSessionFixture] },
        {
          ...given,
          signedOut: {
            sessionId: phone.id,
            message: "Signed out Safari on iOS.",
          },
        }
      )
    )

    const status = screen.getByRole("status")
    expect(status).toHaveTextContent("Signed out Safari on iOS.")
    expect(status).toHaveFocus()
    // Focus never lands on this browser's own sign-out.
    expect(
      screen.getByRole("button", { name: "Sign out here" })
    ).not.toHaveFocus()
  })

  it("holds a row while it signs out, and keeps a refusal on it", () => {
    renderList(READY, {
      revokingId: otherSessionFixtures[1]!.id,
      errors: { [otherSessionFixtures[0]!.id]: "No session with that id." },
    })

    const phone = screen.getByRole("button", {
      name: /^Sign out Safari on iOS/,
    })
    expect(phone).toBeDisabled()
    expect(phone).toHaveTextContent("Signing out…")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No session with that id."
    )
  })

  it("holds every other browser's sign-out while one runs, so each lands and is said in turn", () => {
    renderList(READY, { revokingId: otherSessionFixtures[1]!.id })

    const chrome = screen.getByRole("button", {
      name: /^Sign out Chrome on Windows/,
    })
    // Waiting, not signing out: its own label stays.
    expect(chrome).toBeDisabled()
    expect(chrome).toHaveTextContent(/^Sign out$/)
    // This browser's own sign-out is not another browser's.
    expect(screen.getByRole("button", { name: "Sign out here" })).toBeEnabled()
  })

  it("confirms signing out everywhere, saying this browser goes too", async () => {
    const given = renderList(READY)

    fireEvent.click(
      screen.getByRole("button", { name: "Sign out everywhere…" })
    )
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(SIGN_OUT_EVERYWHERE_CONSEQUENCE)
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Sign out everywhere" })
    )
    expect(given.onSignOutEverywhere).toHaveBeenCalledOnce()
  })

  it("says so when no other browser is signed in, and offers the password", () => {
    renderList({ status: "ready", sessions: [currentSessionFixture] })

    const empty = screen
      .getByText("No other sessions")
      .closest('[data-slot="empty-state"]')!
    expect(empty).toHaveTextContent("Only this browser is signed in.")
    expect(
      within(empty as HTMLElement).getByRole("link", {
        name: "Change your password",
      })
    ).toHaveAttribute("href", "#password")
    expect(rows()).toHaveLength(1)
  })

  it("shows rows at their size while it loads, and nothing to sign out", () => {
    renderList({ status: "loading" })

    expect(screen.getByRole("status")).toHaveTextContent("Loading")
    expect(screen.queryByRole("list")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Sign out everywhere…" })
    ).toBeDisabled()
  })

  it("shows its failure with the reference and a retry, never an empty list", () => {
    const given = renderList({
      status: "failed",
      failure: { reference: "req_01K5W3J9Q7ZC2X8B4N6M0PTRVA", refusal: null },
      retrying: false,
    })

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Your sessions did not load")
    expect(alert).toHaveTextContent("req_01K5W3J9Q7ZC2X8B4N6M0PTRVA")
    expect(screen.queryByText("No other sessions")).not.toBeInTheDocument()
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    expect(given.onRetry).toHaveBeenCalledOnce()
  })
})
