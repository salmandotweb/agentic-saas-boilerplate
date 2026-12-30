import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { New__Pascal__Dialog } from "./new-__kebab__-dialog"

/** The new-__human__ dialog: a name, checked before it is sent. */

function renderDialog(
  overrides: Partial<Parameters<typeof New__Pascal__Dialog>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <New__Pascal__Dialog
      open
      onOpenChange={vi.fn()}
      status="idle"
      serverErrors={{}}
      failure={null}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return { onSubmit }
}

describe("New__Pascal__Dialog", () => {
  it("creates with the name, trimmed", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "  Quarterly review " },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create __human__" }))

    expect(onSubmit).toHaveBeenCalledWith({ name: "Quarterly review" })
  })

  it("asks for a name before sending anything", () => {
    const { onSubmit } = renderDialog()

    fireEvent.click(screen.getByRole("button", { name: "Create __human__" }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      "Enter a name."
    )
  })

  it("shows the API's refusal under the name, and one about no field above the form", () => {
    renderDialog({
      serverErrors: { name: "Use at most 120 characters." },
      failure: "That did not save. Try again.",
    })

    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      "Use at most 120 characters."
    )
    expect(screen.getByText("That did not save. Try again.")).toHaveAttribute(
      "role",
      "alert"
    )
  })

  it("holds the form while the __human__ is created", () => {
    const { onSubmit } = renderDialog({ status: "creating" })

    expect(screen.getByLabelText("Name")).toBeDisabled()
    const submit = screen.getByRole("button", { name: "Creating…" })
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
