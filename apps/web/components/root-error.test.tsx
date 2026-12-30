import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { RootError } from "./root-error"
import { supportHref } from "./support-link"

describe("RootError", () => {
  it("links support with the reference as the email's subject, and retries", () => {
    const retry = vi.fn()
    render(
      <RootError
        error={Object.assign(new Error("boom"), { digest: "3052491187" })}
        retry={retry}
      />
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Try again, or send support the reference below."
    )
    expect(within(alert).getByText("Reference 3052491187")).toBeInTheDocument()
    expect(
      within(alert).getByRole("link", { name: "support" })
    ).toHaveAttribute(
      "href",
      "mailto:support@acme.test?subject=Reference%203052491187"
    )
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it("still links support when there is no reference to send", () => {
    render(<RootError error={new Error("boom")} retry={vi.fn()} />)

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Try again, or contact support if it keeps failing."
    )
    expect(
      within(alert).getByRole("link", { name: "support" })
    ).toHaveAttribute("href", "mailto:support@acme.test")
  })
})

describe("supportHref", () => {
  it("encodes a reference so the subject survives any character in it", () => {
    expect(supportHref("req 1&body=x")).toBe(
      "mailto:support@acme.test?subject=Reference%20req%201%26body%3Dx"
    )
    expect(supportHref(null)).toBe("mailto:support@acme.test")
  })
})
