import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { RequestResetForm } from "./request-reset-form"

function renderForm(
  props: Partial<Parameters<typeof RequestResetForm>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <RequestResetForm
      status="idle"
      emailError={null}
      failure={null}
      signInHref="/sign-in"
      onSubmit={onSubmit}
      {...props}
    />
  )
  return { onSubmit }
}

describe("RequestResetForm", () => {
  it("asks for the address in one short line", () => {
    renderForm()

    expect(
      screen.getByRole("heading", { name: "Reset your password" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("We'll email you a link to choose a new password.")
    ).toBeInTheDocument()
  })

  it("sends the trimmed address", () => {
    const { onSubmit } = renderForm()

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "  amelia@acme.dev " },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }))

    expect(onSubmit).toHaveBeenCalledWith("amelia@acme.dev")
  })

  it("says back the address it sent to, without saying whether it has an account", () => {
    renderForm({ status: "sent", sentTo: "amelia@acme.dev" })

    expect(
      screen.getByRole("heading", { name: "Check your email" })
    ).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(
      "If amelia@acme.dev has an account, a reset link is on its way."
    )
    // How long it lasts is the card's footnote, not a third line of the body.
    expect(screen.getByRole("status")).not.toHaveTextContent(/hour/)
    expect(screen.getByText("Links work for one hour.")).toBeInTheDocument()
    expect(screen.queryByLabelText("Email")).not.toBeInTheDocument()
  })

  it("confirms the same way when the address is not known to the card", () => {
    renderForm({ status: "sent" })

    expect(screen.getByRole("status")).toHaveTextContent(
      "If that address has an account, a reset link is on its way."
    )
  })

  it("goes back to the form, the address kept, to fix a mistyped one", () => {
    const onStartOver = vi.fn()
    const props = {
      emailError: null,
      failure: null,
      signInHref: "/sign-in",
      onSubmit: vi.fn(),
      onStartOver,
    }
    const { rerender } = render(<RequestResetForm {...props} status="idle" />)
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "amelia@shipgild.dev" },
    })
    rerender(
      <RequestResetForm {...props} status="sent" sentTo="amelia@shipgild.dev" />
    )

    fireEvent.click(
      screen.getByRole("button", { name: "Use a different email" })
    )
    expect(onStartOver).toHaveBeenCalledOnce()

    rerender(<RequestResetForm {...props} status="idle" />)
    expect(screen.getByLabelText("Email")).toHaveValue("amelia@shipgild.dev")
  })

  it("offers no way back to the form without a handler for it", () => {
    renderForm({ status: "sent", sentTo: "amelia@acme.dev" })

    expect(
      screen.queryByRole("button", { name: "Use a different email" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Back to sign in" })
    ).toHaveAttribute("href", "/sign-in")
  })

  it("moves focus to the new heading when the card changes under the reader", () => {
    const props = {
      status: "idle" as const,
      emailError: null,
      failure: null,
      signInHref: "/sign-in",
      onSubmit: vi.fn(),
    }
    const { rerender } = render(<RequestResetForm {...props} />)
    const submit = screen.getByRole("button", { name: "Send reset link" })
    submit.focus()
    expect(submit).toHaveFocus()

    rerender(<RequestResetForm {...props} status="sent" />)

    expect(
      screen.getByRole("heading", { name: "Check your email" })
    ).toHaveFocus()
  })

  it("keeps the form after a dead link, with one line saying why", () => {
    renderForm({ expired: true })

    expect(
      screen.getByRole("heading", { name: "Reset your password" })
    ).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That reset link has expired or was already used."
    )
    expect(
      screen.getByRole("button", { name: "Send reset link" })
    ).toBeInTheDocument()
  })

  it("puts an address error under the field", () => {
    renderForm({ emailError: "Enter a valid email address." })

    const field = screen.getByLabelText("Email")
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAccessibleDescription("Enter a valid email address.")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("announces a failure that is about no one field above the form", () => {
    renderForm({ failure: "We could not reach Acme.", expired: true })

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("We could not reach Acme.")
    expect(alert.compareDocumentPosition(screen.getByLabelText("Email"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  })

  it("holds the action while the request is in flight", () => {
    renderForm({ status: "sending" })

    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled()
  })

  it("links back to sign in", () => {
    renderForm()

    expect(
      screen.getByRole("link", { name: "Back to sign in" })
    ).toHaveAttribute("href", "/sign-in")
  })
})
