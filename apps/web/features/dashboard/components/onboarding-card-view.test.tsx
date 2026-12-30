import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  OnboardingCardView,
  type OnboardingCardViewProps,
} from "./onboarding-card-view"

/**
 * Scope 08's "Onboarding card" row, as the card shows it: three steps, each
 * ticked in place as it holds; an `owner` with an action on each, and a
 * `viewer` with the same three, each step it cannot take saying whom to
 * ask instead of an action; "Dismiss" for everyone.
 */

const nothingDone = {
  name_workspace: false,
  invite_teammate: false,
  create_project: false,
}

function renderCard(overrides: Partial<OnboardingCardViewProps> = {}) {
  const props: OnboardingCardViewProps = {
    workspaceName: "Ada's workspace",
    steps: nothingDone,
    canRename: true,
    canInvite: true,
    canCreateProject: true,
    onRename: vi.fn(),
    onInvite: vi.fn(),
    onCreateProject: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  }
  render(<OnboardingCardView {...props} />)
  const list = screen.getByRole("list", { name: "Setup steps" })
  return { props, rows: Array.from(list.children) as HTMLElement[] }
}

describe("OnboardingCardView", () => {
  it("shows a new owner three steps in order, each with its action", () => {
    const { props, rows } = renderCard()

    expect(
      screen.getByRole("heading", { level: 2, name: "Set up Ada's workspace" })
    ).toBeInTheDocument()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("Name your workspace, to do")
    expect(rows[1]).toHaveTextContent("Invite people, to do")
    expect(rows[2]).toHaveTextContent("Create a project, to do")
    expect(rows[0]).toHaveAttribute("aria-current", "step")
    expect(screen.getByText(/of 3 done/)).toHaveTextContent("0 of 3 done")
    expect(
      screen.getByText("Three quick steps to get your team started.")
    ).toBeInTheDocument()

    // One short line each on what the open step asks for.
    expect(rows[0]).toHaveTextContent("Use the name your team knows it by.")
    expect(rows[1]).toHaveTextContent(
      "Bring the people you work with into this workspace."
    )
    expect(rows[2]).toHaveTextContent("Give your team's work a place to live.")

    expect(screen.getByRole("button", { name: "Rename" })).toBeEnabled()
    fireEvent.click(screen.getByRole("button", { name: "Invite" }))
    expect(props.onInvite).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "New project" }))
    expect(props.onCreateProject).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(props.onDismiss).toHaveBeenCalledOnce()
  })

  it("fills only the next step's action; the rest are outlined, and none is the highlight", () => {
    renderCard()

    expect(screen.getByRole("button", { name: "Rename" })).toHaveAttribute(
      "data-variant",
      "cta"
    )
    for (const name of ["Invite", "New project"]) {
      const button = screen.getByRole("button", { name })
      expect(button).toHaveAttribute("data-variant", "cta-outline")
    }
    expect(document.body.innerHTML).not.toMatch(/highlight/)
  })

  it("ticks each step in place as a rename and an invitation land", () => {
    const { rows } = renderCard({
      steps: { ...nothingDone, name_workspace: true, invite_teammate: true },
      workspaceName: "Analytical Engines",
    })

    // A done step is its tick and a muted title, and nothing more.
    expect(rows[0]).toHaveTextContent(/^Name your workspace, done$/)
    expect(rows[1]).toHaveTextContent(/^Invite people, done$/)
    for (const [row, title] of [
      [rows[0]!, "Name your workspace"],
      [rows[1]!, "Invite people"],
    ] as const) {
      expect(within(row).getByText(title)).toHaveClass("text-muted-foreground")
    }
    expect(within(rows[2]!).getByText("Create a project")).toHaveClass(
      "text-foreground"
    )
    expect(screen.getByText("Set up Analytical Engines")).toBeInTheDocument()
    expect(rows[2]).toHaveAttribute("aria-current", "step")
    expect(screen.getByText(/of 3 done/)).toHaveTextContent("2 of 3 done")
    // A done step offers nothing more; the one left is now the filled CTA.
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull()
    expect(screen.getByRole("button", { name: "New project" })).toHaveAttribute(
      "data-variant",
      "cta"
    )
  })

  it("shows a viewer all three, each step they cannot take saying whom to ask", () => {
    const { rows } = renderCard({
      canRename: false,
      canInvite: false,
      canCreateProject: false,
      // A viewer's Workspace already holds two Members.
      steps: { ...nothingDone, invite_teammate: true },
    })

    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("Ask an admin or the owner to rename it.")
    expect(within(rows[0]!).queryByRole("button")).toBeNull()
    expect(rows[1]).toHaveTextContent("Invite people, done")
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull()
    expect(rows[2]).toHaveTextContent(
      "Ask a member, an admin or the owner to create one."
    )
    expect(screen.queryByRole("button", { name: "New project" })).toBeNull()
    // Hiding the card is everyone's.
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled()
  })

  it("renames the workspace on the card, its Save the one filled CTA", () => {
    const { props, rows } = renderCard()

    fireEvent.click(screen.getByRole("button", { name: "Rename" }))
    const form = screen.getByRole("form", { name: "Rename the workspace" })
    const field = within(form).getByLabelText("Workspace name")
    expect(field).toHaveFocus()
    expect(field).toHaveValue("Ada's workspace")
    // Nothing to save until the name changes.
    const save = within(form).getByRole("button", { name: "Save" })
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute("data-variant", "cta")
    expect(
      within(rows[0]!).queryByRole("button", { name: "Rename" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Invite" })).toHaveAttribute(
      "data-variant",
      "cta-outline"
    )

    fireEvent.change(field, { target: { value: "  Analytical Engines " } })
    fireEvent.click(save)
    expect(props.onRename).toHaveBeenCalledExactlyOnceWith("Analytical Engines")
  })

  it("refuses an empty name under the field, as the settings form does", () => {
    const { props } = renderCard()

    fireEvent.click(screen.getByRole("button", { name: "Rename" }))
    const field = screen.getByLabelText("Workspace name")
    fireEvent.change(field, { target: { value: "   " } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(props.onRename).not.toHaveBeenCalled()
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.")
    expect(field).toHaveAttribute("aria-invalid", "true")
  })

  it("holds the field while the name saves, and says why it did not", () => {
    renderCard({
      defaultRenameOpen: true,
      renaming: true,
      renameFailure: null,
    })
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled()
    expect(screen.getByLabelText("Workspace name")).toBeDisabled()
    expect(
      screen.getByRole("form", { name: "Rename the workspace" })
    ).toHaveAttribute("aria-busy", "true")
  })

  it("shows the API's refusal under the field", () => {
    renderCard({
      defaultRenameOpen: true,
      renameFailure: "We could not reach Acme.",
    })
    const field = screen.getByLabelText("Workspace name")
    expect(field).not.toHaveFocus()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "We could not reach Acme."
    )
    expect(field).toHaveAccessibleDescription("We could not reach Acme.")
  })

  it("closes the field on Cancel and hands focus back to Rename", () => {
    const onRenameCancel = vi.fn()
    renderCard({ onRenameCancel })

    fireEvent.click(screen.getByRole("button", { name: "Rename" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    expect(
      screen.queryByRole("form", { name: "Rename the workspace" })
    ).toBeNull()
    expect(screen.getByRole("button", { name: "Rename" })).toHaveFocus()
    expect(onRenameCancel).toHaveBeenCalledOnce()
  })

  it("says whom to ask to invite when a member's Workspace still holds one Member", () => {
    const { rows } = renderCard({ canRename: false, canInvite: false })
    expect(rows[1]).toHaveTextContent(
      "Ask an admin or the owner to invite people."
    )
  })

  it("holds Dismiss while it saves, and says when the save failed", () => {
    renderCard({
      dismissing: true,
      dismissFailure: "Acme could not be reached.",
    })

    expect(screen.getByRole("button", { name: "Hiding…" })).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Acme could not be reached."
    )
  })
})
