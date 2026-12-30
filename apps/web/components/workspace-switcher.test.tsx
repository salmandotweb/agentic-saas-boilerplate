import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  ACME_WORKSPACE_ID,
  ADA_WORKSPACE_ID,
  sessionFixture,
} from "@/features/auth/fixtures"

import { WorkspaceSwitcher, type WorkspaceOption } from "./workspace-switcher"

const workspaces: WorkspaceOption[] = sessionFixture.workspaces.map(
  ({ id, name, slug, role, plan }) => ({ id, name, slug, role, plan })
)

function renderSwitcher(
  overrides: Partial<Parameters<typeof WorkspaceSwitcher>[0]> = {}
) {
  const props = {
    workspaces,
    activeWorkspaceId: ADA_WORKSPACE_ID,
    onSelectWorkspace: vi.fn(),
    onCreateWorkspace: vi.fn(),
    ...overrides,
  }
  render(<WorkspaceSwitcher {...props} />)
  return props
}

async function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: "Switch workspace" }))
  return screen.findByRole("menu")
}

describe("WorkspaceSwitcher", () => {
  it("names the active Workspace as the location", () => {
    renderSwitcher()

    const trigger = screen.getByRole("button", { name: "Switch workspace" })
    expect(within(trigger).getByText("Ada's workspace")).toBeInTheDocument()
  })

  it("lists every Workspace in the envelope, with the slug, the role and the plan", async () => {
    renderSwitcher()
    const menu = await openMenu()

    const acme = within(menu).getByRole("menuitem", { name: /Acme/ })
    expect(within(acme).getByText("acme")).toBeInTheDocument()
    expect(within(acme).getByText("Member")).toBeInTheDocument()
    expect(within(acme).getByText("Pro")).toBeInTheDocument()
    const home = within(menu).getByRole("menuitem", {
      name: /Ada's workspace/,
    })
    expect(within(home).getByText("ada")).toBeInTheDocument()
    expect(within(home).getByText("Owner")).toBeInTheDocument()
    expect(within(home).getByText("Free")).toBeInTheDocument()
    expect(within(home).getByText("(current)")).toBeInTheDocument()
  })

  it("offers Create workspace after the Workspaces, and asks for its dialog", async () => {
    const props = renderSwitcher()
    const menu = await openMenu()

    const items = within(menu).getAllByRole("menuitem")
    const create = within(menu).getByRole("menuitem", {
      name: "Create workspace",
    })
    // Below every Workspace in the envelope.
    expect(items.indexOf(create)).toBe(workspaces.length)
    fireEvent.click(create)
    expect(props.onCreateWorkspace).toHaveBeenCalledTimes(1)
    expect(props.onSelectWorkspace).not.toHaveBeenCalled()
  })

  it("links the active Workspace's settings", async () => {
    renderSwitcher()
    const menu = await openMenu()

    expect(
      within(menu).getByRole("menuitem", { name: "Workspace settings" })
    ).toHaveAttribute("href", "/settings")
  })

  it("offers Create workspace to a User in no Workspace, and no settings", async () => {
    const props = renderSwitcher({ workspaces: [], activeWorkspaceId: null })
    const menu = await openMenu()

    expect(
      within(menu).queryByRole("menuitem", { name: "Workspace settings" })
    ).toBeNull()
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Create workspace" })
    )
    expect(props.onCreateWorkspace).toHaveBeenCalledTimes(1)
  })

  it("switches Workspace, and does nothing for the one already active", async () => {
    const props = renderSwitcher()
    const menu = await openMenu()

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Acme/ }))
    expect(props.onSelectWorkspace).toHaveBeenCalledWith(ACME_WORKSPACE_ID)

    const again = await openMenu()
    fireEvent.click(
      within(again).getByRole("menuitem", { name: /Ada's workspace/ })
    )
    expect(props.onSelectWorkspace).toHaveBeenCalledTimes(1)
  })

  it("shows a switch in flight on the trigger: muted, with a spinner", () => {
    renderSwitcher({ pending: true, activeWorkspaceId: ACME_WORKSPACE_ID })

    const trigger = screen.getByRole("button", { name: "Switch workspace" })
    expect(trigger).toHaveAttribute("aria-busy", "true")
    // The caller names where the reader is going; the label is already it.
    expect(within(trigger).getByText("Acme")).toHaveClass(
      "text-muted-foreground"
    )
    expect(
      trigger.querySelector('[data-slot="switcher-spinner"]')
    ).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Switching…")
  })

  it("keeps the chevron and says nothing while no switch is in flight", () => {
    renderSwitcher()

    const trigger = screen.getByRole("button", { name: "Switch workspace" })
    expect(trigger).toHaveAttribute("aria-busy", "false")
    expect(trigger.querySelector('[data-slot="switcher-spinner"]')).toBeNull()
    expect(within(trigger).getByText("Ada's workspace")).not.toHaveClass(
      "text-muted-foreground"
    )
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
  })

  it("truncates a long name rather than pushing the top bar wider", () => {
    renderSwitcher()

    const trigger = screen.getByRole("button", { name: "Switch workspace" })
    expect(trigger).toHaveClass("min-w-0", "max-w-full", "shrink")
    expect(trigger).not.toHaveClass("shrink-0")
    expect(within(trigger).getByText("Ada's workspace")).toHaveClass("truncate")
  })

  it("says so for a User in no Workspace", () => {
    renderSwitcher({ workspaces: [], activeWorkspaceId: null })

    expect(screen.getByText("No workspace")).toBeInTheDocument()
  })
})
