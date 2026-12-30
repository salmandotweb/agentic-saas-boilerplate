import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { WorkspaceGeneralForm } from "./workspace-general-form"

const saved = { name: "Ada's workspace", slug: "adas-workspace" }
const workspaceId = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"

function renderForm(
  overrides: Partial<Parameters<typeof WorkspaceGeneralForm>[0]> = {}
) {
  const onSubmit = vi.fn()
  render(
    <WorkspaceGeneralForm
      workspaceId={workspaceId}
      saved={saved}
      editable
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

describe("WorkspaceGeneralForm", () => {
  it("renames the workspace, sending only what changed", () => {
    const { onSubmit } = renderForm()
    const save = screen.getByRole("button", { name: "Save changes" })
    expect(save).toBeDisabled()

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "  Northwind  " },
    })
    fireEvent.click(save)

    expect(onSubmit).toHaveBeenCalledWith({ name: "Northwind" })
  })

  it("sends a reserved slug for the API to refuse, as it refuses every reserved word", () => {
    // One list (`RESERVED_SLUGS`), one answer: the API's `409`, shown under
    // the field (next case). The form no longer refuses `pricing` itself
    // while letting `settings` through (scope 02).
    const { onSubmit } = renderForm()

    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "pricing" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))

    expect(onSubmit).toHaveBeenCalledWith({ slug: "pricing" })
  })

  it("shows the API's refusal under the slug", () => {
    renderForm({ serverErrors: { slug: '"settings" is reserved.' } })

    expect(screen.getByLabelText("Slug")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(screen.getByText('"settings" is reserved.')).toBeInTheDocument()
  })

  it("drops a refusal once its field is edited, and keeps the other's", () => {
    renderForm({
      serverErrors: {
        name: "Name is too long.",
        slug: '"settings" is reserved.',
      },
    })

    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "settings-team" },
    })

    expect(
      screen.queryByText('"settings" is reserved.')
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Slug")).not.toHaveAttribute("aria-invalid")
    expect(screen.getByText("Name is too long.")).toBeInTheDocument()
  })

  it("says where the slug shows, and that no link breaks when it changes", () => {
    renderForm()

    expect(
      screen.getByText(
        "Shown in the switcher and on invitations. No links use it."
      )
    ).toBeInTheDocument()
  })

  it("reads as plain values below admin, with the reason", () => {
    renderForm({ editable: false })

    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull()
    expect(screen.queryByRole("textbox", { name: "Slug" })).toBeNull()
    expect(screen.getByText("adas-workspace")).toBeInTheDocument()
    expect(
      screen.getByText("Only an admin or the owner can change these.")
    ).toBeInTheDocument()
    expect(
      screen.getByText("Shown in the switcher and on invitations.")
    ).toBeInTheDocument()
  })

  it.each([
    ["an admin", true],
    ["a role below admin", false],
  ])(
    "shows %s the workspace's ID, with a button to copy it",
    (_who, editable) => {
      renderForm({ editable })

      const field = screen.getByLabelText("Workspace ID")
      expect(field).toHaveValue(workspaceId)
      expect(field).toHaveAttribute("readonly")
      expect(
        screen.getByRole("button", { name: "Copy Workspace ID" })
      ).toBeInTheDocument()
      expect(
        screen.getByText("Use this ID in API requests.")
      ).toBeInTheDocument()
    }
  )

  it("reports a save beside the button, and says it is saving meanwhile", () => {
    const { rerender } = render(
      <WorkspaceGeneralForm
        workspaceId={workspaceId}
        saved={saved}
        editable
        status="saving"
        serverErrors={{}}
        failure={null}
        notice={null}
        onSubmit={vi.fn()}
      />
    )
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled()

    rerender(
      <WorkspaceGeneralForm
        workspaceId={workspaceId}
        saved={saved}
        editable
        status="idle"
        serverErrors={{}}
        failure={null}
        notice="Saved."
        onSubmit={vi.fn()}
      />
    )
    expect(screen.getByRole("status")).toHaveTextContent("Saved.")
  })
})
