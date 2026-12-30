import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { NewProjectDialog } from "./new-project-dialog"

/**
 * The new-project dialog (scope 03): name, the derived and editable slug and
 * a description — the count of active Projects against the plan before
 * anything is typed, and the Free limit inline from the `403` (scope 06).
 */

const FREE_LIMIT = {
  limit: { key: "projects" as const, value: 3 },
  current: 3,
  upgrade_path: "pro" as const,
}

function renderDialog(
  overrides: Partial<Parameters<typeof NewProjectDialog>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <NewProjectDialog
      open
      onOpenChange={vi.fn()}
      status="idle"
      serverErrors={{}}
      failure={null}
      planLimit={null}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return { onSubmit }
}

describe("NewProjectDialog", () => {
  it("says only the name is needed, and where the slug comes from", () => {
    renderDialog()

    expect(
      screen.getByText("Only a name is needed. You can change the rest later.")
    ).toBeInTheDocument()
    const slug = screen.getByLabelText("Slug")
    expect(slug).toHaveAccessibleDescription("Filled in from the name.")

    fireEvent.change(slug, { target: { value: "checkout" } })
    expect(slug).toHaveAccessibleDescription(
      "Lowercase letters, numbers and hyphens."
    )
  })

  it("derives the slug from the name until the slug is edited", () => {
    renderDialog()
    const name = screen.getByLabelText("Name")
    const slug = screen.getByLabelText("Slug")

    fireEvent.change(name, { target: { value: "Checkout v2" } })
    expect(slug).toHaveValue("checkout-v2")

    fireEvent.change(slug, { target: { value: "checkout" } })
    fireEvent.change(name, { target: { value: "Checkout revamp" } })
    expect(slug).toHaveValue("checkout")
  })

  it("creates with the name, its slug and the description", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Billing" },
    })
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Invoices and refunds." },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    expect(onSubmit).toHaveBeenCalledWith({
      name: "Billing",
      slug: "billing",
      description: "Invoices and refunds.",
    })
  })

  it("leaves out a cleared slug, which the API derives, and an empty description", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Billing" },
    })
    fireEvent.change(screen.getByLabelText("Slug"), { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    expect(onSubmit).toHaveBeenCalledWith({ name: "Billing" })
  })

  it("refuses a reserved slug and a missing name before any request", () => {
    const { onSubmit } = renderDialog()

    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "settings" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Create project" }))

    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText("Enter a name.")).toBeInTheDocument()
    expect(
      screen.getByText("That slug is reserved. Choose another.")
    ).toBeInTheDocument()
  })

  it("counts the active Projects against the plan before anything is typed", () => {
    renderDialog({ allowance: { used: 2, limit: 3 } })

    expect(
      document.querySelector('[data-slot="project-counter"]')
    ).toHaveTextContent("2 of 3 active projects")
    expect(screen.queryByText(/free a slot/)).not.toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("names the remedy up front once every slot is taken", () => {
    renderDialog({ allowance: { used: 3, limit: 3 } })

    expect(
      document.querySelector('[data-slot="project-counter"]')
    ).toHaveTextContent("3 of 3 active projects")
    expect(
      screen.getByText(
        "Archive a project you have finished with to free a slot."
      )
    ).toBeInTheDocument()
  })

  it("tells a member, who cannot archive, who can", () => {
    renderDialog({ allowance: { used: 3, limit: 3 }, canArchive: false })

    expect(
      screen.getByText(
        "Ask an admin or the owner to archive a project you have finished with."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Archive a project/)).not.toBeInTheDocument()
  })

  it("shows no count where the plan has no limit", () => {
    renderDialog({ allowance: null })

    expect(document.querySelector('[data-slot="project-counter"]')).toBeNull()
  })

  it("replaces the count with the refusal, which carries the same count", () => {
    renderDialog({ allowance: { used: 3, limit: 3 }, planLimit: FREE_LIMIT })

    expect(document.querySelector('[data-slot="project-counter"]')).toBeNull()
    expect(screen.getAllByText(/free a slot/)).toHaveLength(1)
  })

  it("shows the Free limit inline, naming the limit and the plan that lifts it", () => {
    renderDialog({ planLimit: FREE_LIMIT })

    const notice = screen.getByRole("alert")
    expect(notice).toHaveTextContent("Project limit reached")
    expect(notice).toHaveTextContent("3 of 3 active projects")
    expect(notice).toHaveTextContent("Pro lifts this limit")
    expect(notice).toHaveTextContent(
      "Archive a project you have finished with to free a slot."
    )
  })
})
