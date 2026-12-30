import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { AuthRouteError } from "./auth-route-error"

describe("AuthRouteError", () => {
  it("says nothing changed, without guessing at a cause, with the reference to send support and a retry", () => {
    const retry = vi.fn()
    render(
      <AuthRouteError
        error={Object.assign(new Error("fetch failed"), {
          digest: "3052491187",
        })}
        retry={retry}
      />
    )

    expect(
      screen.getByRole("heading", { name: "This page did not load" })
    ).toBeInTheDocument()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Nothing was changed. Try again, or send support the reference below."
    )
    // `/reset` reads nothing from the server, and a render failure is no
    // network failure: the card names no cause.
    expect(alert).not.toHaveTextContent(/reach/)
    expect(screen.getByText("Reference 3052491187")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "support" })).toHaveAttribute(
      "href",
      "mailto:support@acme.test?subject=Reference%203052491187"
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it("says to contact support when there is no reference to send", () => {
    render(<AuthRouteError error={new Error("boom")} retry={vi.fn()} />)

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Nothing was changed. Try again, or contact support if it keeps failing."
    )
    expect(screen.queryByText(/^Reference /)).toBeNull()
    expect(screen.getByRole("link", { name: "support" })).toHaveAttribute(
      "href",
      "mailto:support@acme.test"
    )
  })
})
