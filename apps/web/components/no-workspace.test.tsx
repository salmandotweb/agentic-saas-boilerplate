import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { NoWorkspaceView } from "./no-workspace"

/**
 * A Workspace's page for a User in none (scope 02, 11): the page is the empty
 * state, and the way on is creating a Workspace — which such a User may do —
 * or an invitation from the team.
 */
describe("NoWorkspaceView", () => {
  it("is the page's heading, with one sentence naming both ways back in", () => {
    render(<NoWorkspaceView onCreate={vi.fn()} />)

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "You are not in a workspace",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Create a workspace, or open an invitation from your team."
      )
    ).toBeInTheDocument()
  })

  it("offers to create a workspace", () => {
    const onCreate = vi.fn()
    render(<NoWorkspaceView onCreate={onCreate} />)

    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }))

    expect(onCreate).toHaveBeenCalledOnce()
  })
})
