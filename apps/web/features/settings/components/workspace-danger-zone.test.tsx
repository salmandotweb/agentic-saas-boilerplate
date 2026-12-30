import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { memberFixtures, ownerFixture } from "@/features/members/fixtures"

import {
  OWNER_ONLY,
  TRANSFER_ROW,
  transferCandidates,
  transferConsequence,
  WORKSPACE_DELETE_CONSEQUENCE,
  WORKSPACE_DELETE_ROW,
  type WorkspaceTransfer,
  WorkspaceDangerZone,
} from "./workspace-danger-zone"

/**
 * Scope 02's row "Settings pages and uniform danger zones", for the
 * Workspace: transferring and deleting each take the typed name and state
 * their consequence, and only an `owner` has them enabled (scope 08's
 * inventory, Workspace settings); a transfer names its new owner first
 * (scope 02).
 */

const [, sam] = memberFixtures

function transfer(overrides: Partial<WorkspaceTransfer> = {}) {
  return {
    allowed: true,
    candidates: transferCandidates(memberFixtures, ownerFixture.user_id),
    pending: false,
    failure: null,
    transferredTo: null,
    onTransfer: vi.fn(() => Promise.resolve()),
    onDismissFailure: vi.fn(),
    ...overrides,
  } satisfies WorkspaceTransfer
}

function renderZone(
  overrides: Partial<Parameters<typeof WorkspaceDangerZone>[0]> = {}
) {
  const props = {
    workspaceName: "Ada's workspace",
    transfer: transfer(),
    canDelete: true,
    deleting: false,
    failure: null,
    onDelete: vi.fn(() => Promise.resolve()),
    ...overrides,
  }
  render(<WorkspaceDangerZone {...props} />)
  return props
}

function rowOf(title: string) {
  return screen.getByRole("heading", { name: title }).closest("div")!
    .parentElement!
}

describe("WorkspaceDangerZone: delete", () => {
  it("states that it is permanent and for everyone, and what goes with it", () => {
    renderZone()

    expect(
      within(rowOf("Delete this workspace")).getByText(WORKSPACE_DELETE_ROW)
    ).toBeInTheDocument()
    expect(WORKSPACE_DELETE_ROW).toMatch(/Permanently/)
    expect(WORKSPACE_DELETE_ROW).toMatch(/every member/)
    // The dialog names the history — the audit log — among what is deleted.
    expect(WORKSPACE_DELETE_CONSEQUENCE).toMatch(
      /projects, members and history/
    )
    expect(WORKSPACE_DELETE_CONSEQUENCE).toMatch(/can't be undone/)
  })

  it("deletes only after the owner types the workspace's name", async () => {
    const { onDelete } = renderZone()

    fireEvent.click(screen.getByRole("button", { name: "Delete workspace…" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Delete Ada's workspace?")
    expect(dialog).toHaveTextContent(WORKSPACE_DELETE_CONSEQUENCE)
    const confirm = screen.getByRole("button", { name: "Delete workspace" })
    expect(confirm).toBeDisabled()

    fireEvent.change(
      screen.getByLabelText("Type “Ada's workspace” to confirm"),
      { target: { value: "Ada's workspace" } }
    )
    fireEvent.click(confirm)

    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
  })

  it("accepts the name as a phone types it, curly apostrophe and all", async () => {
    const { onDelete } = renderZone()

    fireEvent.click(screen.getByRole("button", { name: "Delete workspace…" }))
    await screen.findByRole("dialog")
    fireEvent.change(screen.getByLabelText(/to confirm/), {
      target: { value: "Ada\u2019s workspace" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Delete workspace" }))

    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1))
  })

  it("says it is deleting, and holds the dialog, until the page moves on", async () => {
    let land: () => void = () => {}
    const props = {
      workspaceName: "Ada's workspace",
      transfer: transfer(),
      canDelete: true,
      failure: null,
      onDelete: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            land = resolve
          })
      ),
    }
    const { rerender } = render(
      <WorkspaceDangerZone {...props} deleting={false} />
    )
    fireEvent.click(screen.getByRole("button", { name: "Delete workspace…" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Ada's workspace" },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete workspace" })
    )
    // The container holds `deleting` from the request until the dashboard
    // it moves on to has landed (`isPending || isSuccess`).
    rerender(<WorkspaceDangerZone {...props} deleting />)

    // The delete has answered; the page has not moved on yet.
    await act(async () => land())

    expect(screen.getByRole("dialog")).toBe(dialog)
    expect(
      within(dialog).getByRole("button", { name: "Deleting…" })
    ).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
  })

  it("tells anyone but the owner once why both rows are disabled", () => {
    renderZone({
      transfer: transfer({ allowed: false, candidates: [] }),
      canDelete: false,
    })

    expect(
      screen.getByRole("button", { name: "Delete workspace…" })
    ).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Transfer ownership…" })
    ).toBeDisabled()
    const zone = screen.getByRole("region", { name: "Danger zone" })
    expect(within(zone).getAllByText(OWNER_ONLY)).toHaveLength(1)
    expect(zone).not.toHaveTextContent("Only the owner can delete it.")
    expect(zone).not.toHaveTextContent("Only the owner can transfer it.")
  })

  it("tells the owner the changes reach everyone", () => {
    renderZone()

    expect(
      screen.getByRole("region", { name: "Danger zone" })
    ).toHaveTextContent("Changes here affect everyone in this workspace.")
    expect(screen.queryByText(OWNER_ONLY)).not.toBeInTheDocument()
  })

  it("keeps the dialog open with the API's reason when the delete fails", async () => {
    renderZone({ failure: "Only the owner can delete a workspace." })

    fireEvent.click(screen.getByRole("button", { name: "Delete workspace…" }))
    await screen.findByRole("dialog")

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Only the owner can delete a workspace."
    )
  })
})

describe("WorkspaceDangerZone: transfer ownership", () => {
  it("comes first, stating that the owner becomes an admin", () => {
    renderZone()

    const titles = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent)
    expect(titles).toEqual(["Transfer ownership", "Delete this workspace"])
    expect(
      within(rowOf("Transfer ownership")).getByText(TRANSFER_ROW)
    ).toBeInTheDocument()
    expect(TRANSFER_ROW).toMatch(/You become an admin/)
    expect(transferConsequence(null)).toBe(
      "Choose the new owner below. You become an admin."
    )
    expect(transferConsequence("Sam Reyes")).toBe(
      "Sam Reyes becomes the owner and you become an admin. You can't undo this yourself."
    )
  })

  it("offers every other Member as the new owner, never the owner", () => {
    expect(
      transferCandidates(memberFixtures, ownerFixture.user_id).map(
        (member) => member.name
      )
    ).toEqual(["Sam Reyes"])
  })

  it("transfers only once a new owner is picked and the name is typed", async () => {
    const zone = renderZone()

    fireEvent.click(screen.getByRole("button", { name: "Transfer ownership…" }))
    // Never one click: the trigger opens the confirmation and nothing else.
    expect(zone.transfer.onTransfer).not.toHaveBeenCalled()
    const dialog = await screen.findByRole("dialog")
    // Until someone is picked, the dialog says to pick.
    expect(dialog).toHaveTextContent(transferConsequence(null))
    const confirm = within(dialog).getByRole("button", {
      name: "Transfer ownership",
    })
    const picker = within(dialog).getByRole("radiogroup", {
      name: "New owner",
    })
    expect(within(picker).getAllByRole("radio")).toHaveLength(1)
    expect(picker).toHaveTextContent("sam@example.com")

    // The name alone is not enough while nobody is chosen.
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Ada's workspace" },
    })
    expect(confirm).toBeDisabled()

    // Each radio is named by its whole row: the name, the address, the role.
    fireEvent.click(within(picker).getByRole("radio", { name: /^Sam Reyes/ }))
    await waitFor(() =>
      expect(dialog).toHaveTextContent(transferConsequence("Sam Reyes"))
    )
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(zone.transfer.onTransfer).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: sam!.user_id, name: "Sam Reyes" })
      )
    )
  })

  it("says under the row who can transfer when only that row is closed", () => {
    renderZone({ transfer: transfer({ allowed: false, candidates: [] }) })

    expect(
      screen.getByRole("button", { name: "Transfer ownership…" })
    ).toBeDisabled()
    expect(
      within(rowOf("Transfer ownership")).getByText(
        "Only the owner can transfer it."
      )
    ).toBeInTheDocument()
  })

  it("tells a solo owner nobody else is here, with the way to invite someone", () => {
    renderZone({ transfer: transfer({ candidates: [] }) })

    expect(
      screen.getByRole("button", { name: "Transfer ownership…" })
    ).toBeDisabled()
    const row = rowOf("Transfer ownership")
    expect(row).toHaveTextContent("Nobody else is in this workspace yet.")
    expect(
      within(row).getByRole("link", { name: "Invite people" })
    ).toHaveAttribute("href", "/settings/members")
  })

  it("keeps the dialog open with the API's reason when the transfer fails", async () => {
    renderZone({
      transfer: transfer({
        failure: "That person is not a member of this workspace.",
      }),
    })

    fireEvent.click(screen.getByRole("button", { name: "Transfer ownership…" }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That person is not a member of this workspace."
    )
  })

  it("says who owns it now once it went through", () => {
    renderZone({
      transfer: transfer({
        allowed: false,
        candidates: [],
        transferredTo: "Sam Reyes",
      }),
      canDelete: false,
    })

    expect(screen.getByRole("status")).toHaveTextContent(
      "Sam Reyes now owns this workspace. You are an admin."
    )
    expect(
      screen.queryByText("Only the owner can transfer it.")
    ).not.toBeInTheDocument()
  })
})
