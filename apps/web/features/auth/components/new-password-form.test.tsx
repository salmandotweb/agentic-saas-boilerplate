import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { NewPasswordForm } from "./new-password-form"

function renderForm(
  props: Partial<Parameters<typeof NewPasswordForm>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <NewPasswordForm
      status="idle"
      passwordError={null}
      failure={null}
      onSubmit={onSubmit}
      {...props}
    />
  )
  return { onSubmit }
}

describe("NewPasswordForm", () => {
  it("asks for a new password the browser can offer to generate", () => {
    renderForm()

    const field = screen.getByLabelText("New password")
    expect(field).toHaveAttribute("type", "password")
    expect(field).toHaveAttribute("autocomplete", "new-password")
    // A submit before hydration must not put the password in the URL.
    expect(field.closest("form")).toHaveAttribute("method", "post")
  })

  it("submits the password exactly as typed", () => {
    const { onSubmit } = renderForm()

    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: " correct horse battery staple " },
    })
    fireEvent.click(
      screen.getByRole("button", { name: "Set password and sign in" })
    )

    expect(onSubmit).toHaveBeenCalledWith(" correct horse battery staple ")
  })

  it("states the password rule under the field before the first submit", () => {
    renderForm()

    const field = screen.getByLabelText("New password")
    expect(field).toHaveAccessibleDescription(
      "At least 8 characters. Not your email or a common password."
    )
    expect(field).not.toHaveAttribute("aria-invalid")
  })

  it("puts the API's password sentence under the field, in place of the rule", () => {
    renderForm({
      passwordError:
        "That password appears in every breach list. Pick another.",
    })

    const field = screen.getByLabelText("New password")
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAccessibleDescription(
      "That password appears in every breach list. Pick another."
    )
    expect(
      screen.queryByText(
        "At least 8 characters. Not your email or a common password."
      )
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("announces a failure that is not about the password above the form", () => {
    renderForm({ failure: "We could not reach Acme." })

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("We could not reach Acme.")
    expect(
      alert.compareDocumentPosition(screen.getByLabelText("New password"))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it("holds the action and marks the card busy while saving", () => {
    renderForm({ status: "saving" })

    const button = screen.getByRole("button", { name: "Saving…" })
    expect(button).toBeDisabled()
    expect(button.closest("[aria-busy]")).toHaveAttribute("aria-busy", "true")
  })
})
