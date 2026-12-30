import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { NewWorkspaceDialog } from "./new-workspace-dialog"

/**
 * "Create workspace" from the switcher (scope 02): a name, the slug derived
 * from it as a preview until it is edited, and the API's refusals in place.
 */

function renderDialog(
  overrides: Partial<Parameters<typeof NewWorkspaceDialog>[0]> = {}
) {
  const onSubmit = vi.fn()
  const onOpenChange = vi.fn()
  render(
    <NewWorkspaceDialog
      open
      onOpenChange={onOpenChange}
      status="idle"
      serverErrors={{}}
      failure={null}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return { onSubmit, onOpenChange }
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Create workspace" }))
}

describe("NewWorkspaceDialog", () => {
  it("derives the slug from the name until the slug is edited", () => {
    renderDialog()
    const name = screen.getByLabelText("Name")
    const slug = screen.getByLabelText("Slug")

    fireEvent.change(name, { target: { value: "Ada's lab" } })
    expect(slug).toHaveValue("adas-lab")

    fireEvent.change(slug, { target: { value: "lab" } })
    fireEvent.change(name, { target: { value: "Ada's second lab" } })
    expect(slug).toHaveValue("lab")
  })

  it("says a slug filled in from the name is a suggestion, until one is typed", () => {
    renderDialog()
    const slug = screen.getByLabelText("Slug")

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Globex" },
    })
    expect(slug).toHaveAccessibleDescription(
      "Filled in from the name; we add a number if it's taken."
    )

    fireEvent.change(slug, { target: { value: "globex-labs" } })
    expect(slug).toHaveAccessibleDescription(
      "Shown in the switcher and on invitations."
    )
  })

  it("offers another team's space with its own members, in plain words", () => {
    renderDialog()

    expect(
      screen.getByText(
        "A separate space for another team, with its own members and projects."
      )
    ).toBeInTheDocument()
  })

  it("leaves a derived slug to the API, which suffixes one that is taken", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "  Globex Robotics " },
    })
    submit()

    expect(onSubmit).toHaveBeenCalledWith({ name: "Globex Robotics" })
  })

  it("sends a slug someone typed", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Globex Robotics" },
    })
    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "globex" },
    })
    submit()

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Globex Robotics",
      slug: "globex",
    })
  })

  it("refuses a missing name and a malformed slug before any request", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "Not A Slug" },
    })
    submit()

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText("Enter a name.")).toBeInTheDocument()
    expect(screen.getByLabelText("Slug")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
  })

  it("shows the API's refusals: a slug under its field, anything else above", () => {
    renderDialog({
      serverErrors: { slug: '"pricing" is reserved.' },
      failure:
        "You already own 10 workspaces. Delete one, or transfer it to another member, before creating another.",
    })

    // The slug's refusal is what describes the Slug field.
    expect(screen.getByLabelText("Slug")).toHaveAccessibleDescription(
      '"pricing" is reserved.'
    )
    const alerts = screen
      .getAllByRole("alert")
      .map((alert) => alert.textContent)
    expect(alerts).toEqual([
      "You already own 10 workspaces. Delete one, or transfer it to another member, before creating another.",
      '"pricing" is reserved.',
    ])
  })

  it("holds the dialog open and the controls still while it creates", () => {
    const { onOpenChange } = renderDialog({ status: "creating" })

    expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled()
    expect(screen.getByLabelText("Name")).toBeDisabled()
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
