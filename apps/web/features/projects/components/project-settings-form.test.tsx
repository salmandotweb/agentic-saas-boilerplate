import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { ProjectSettingsForm } from "./project-settings-form"

const saved = {
  name: "Checkout",
  slug: "checkout",
  description: "",
}

function renderForm(
  overrides: Partial<Parameters<typeof ProjectSettingsForm>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <ProjectSettingsForm
      saved={saved}
      editable
      readOnlyReason="A member, an admin or the owner can change these."
      status="idle"
      serverErrors={{}}
      failure={null}
      notice={null}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return { onSubmit }
}

describe("ProjectSettingsForm", () => {
  it("saves only the fields that changed, never archived", () => {
    const { onSubmit } = renderForm()
    const save = screen.getByRole("button", { name: "Save changes" })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Checkout v2" },
    })
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Fewer abandoned carts." },
    })
    fireEvent.click(save)

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Checkout v2",
      description: "Fewer abandoned carts.",
    })
  })

  it("reads as plain values when the caller may not edit, with the reason", () => {
    renderForm({
      editable: false,
      readOnlyReason: "Restore this project to edit these.",
    })

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Save changes" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Restore this project to edit these.")
    ).toBeInTheDocument()
  })
})
