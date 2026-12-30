import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { PROJECT_CONSEQUENCES, ProjectDangerZone } from "./project-danger-zone"

/**
 * The uniform danger zone (scope 02) for a Project (scope 03): each action
 * states its consequence, archive and restore confirm with no name to type,
 * and delete, offered whether the Project is active or archived, takes its
 * name typed out.
 */

const idle = { pending: false, failure: null }

function renderZone(
  overrides: Partial<Parameters<typeof ProjectDangerZone>[0]> = {}
) {
  const props = {
    name: "Checkout",
    archived: false,
    archive: idle,
    remove: idle,
    onArchive: vi.fn(() => Promise.resolve()),
    onRestore: vi.fn(() => Promise.resolve()),
    onDelete: vi.fn(() => Promise.resolve()),
    onDismiss: vi.fn(),
    ...overrides,
  }
  render(<ProjectDangerZone {...props} />)
  return props
}

const said = PROJECT_CONSEQUENCES

describe("ProjectDangerZone", () => {
  it("archives after a confirmation that states the consequence, with no name to type", async () => {
    const props = renderZone()

    expect(screen.getByText(said.archive)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Archive project…" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(said.archive)
    expect(
      within(dialog).queryByLabelText(/to confirm/)
    ).not.toBeInTheDocument()
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive project" })
    )

    await waitFor(() => expect(props.onArchive).toHaveBeenCalledTimes(1))
  })

  it("restores an archived Project the same way, and says it counts again", async () => {
    const props = renderZone({ archived: true })

    expect(
      screen.queryByRole("button", { name: "Archive project…" })
    ).not.toBeInTheDocument()
    expect(screen.getByText(said.restore)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Restore project…" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(said.restore)
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Restore project" })
    )

    await waitFor(() => expect(props.onRestore).toHaveBeenCalledTimes(1))
  })

  it("shows a restore past the Free limit inline, with the limit and the upgrade", async () => {
    // React reports invalid nesting (a notice inside the failure's <p>) here.
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined)
    renderZone({
      archived: true,
      archive: {
        pending: false,
        failure:
          "The Free plan includes 3 active projects, and this workspace has 3. Upgrade to Pro for more.",
        planLimit: {
          limit: { key: "projects", value: 3 },
          current: 3,
          upgrade_path: "pro",
        },
      },
    })

    fireEvent.click(screen.getByRole("button", { name: "Restore project…" }))
    const dialog = await screen.findByRole("dialog")

    expect(
      within(dialog).getByText("Project limit reached")
    ).toBeInTheDocument()
    expect(dialog).toHaveTextContent("3 of 3 active projects")
    expect(dialog).toHaveTextContent("Pro lifts this limit")
    // One announcement, the notice's own, and not drawn inside another box.
    const [alert, ...others] = within(dialog).getAllByRole("alert")
    expect(others).toHaveLength(0)
    expect(alert).toHaveAttribute("data-slot", "plan-limit-notice")
    expect(alert!.closest("p")).toBeNull()
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it("shows any other refusal as the API's sentence", async () => {
    renderZone({
      archive: {
        pending: false,
        failure: "Only an admin or the owner can archive a project.",
      },
    })

    fireEvent.click(screen.getByRole("button", { name: "Archive project…" }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Only an admin or the owner can archive a project."
    )
  })

  it("deletes a Project only after its name is typed", async () => {
    const props = renderZone()

    expect(screen.getByText(said.delete)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Delete project…" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(said.delete)
    const confirm = within(dialog).getByRole("button", {
      name: "Delete project",
    })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Checkout" },
    })
    fireEvent.click(confirm)

    await waitFor(() => expect(props.onDelete).toHaveBeenCalledTimes(1))
  })

  it("offers delete on an archived Project too, behind the same typed name", async () => {
    const props = renderZone({ archived: true })

    expect(screen.getByText(said.delete)).toBeInTheDocument()
    const trigger = screen.getByRole("button", { name: "Delete project…" })
    expect(trigger).toBeEnabled()
    fireEvent.click(trigger)
    const dialog = await screen.findByRole("dialog")
    const typed = within(dialog).getByLabelText(/to confirm/)
    const confirm = within(dialog).getByRole("button", {
      name: "Delete project",
    })

    // The name is read, not guessed at: its case counts.
    fireEvent.change(typed, { target: { value: "checkout" } })
    expect(confirm).toBeDisabled()
    fireEvent.change(typed, { target: { value: "Checkout" } })
    fireEvent.click(confirm)

    await waitFor(() => expect(props.onDelete).toHaveBeenCalledTimes(1))
  })

  it("names the Project in each dialog's title and keeps every consequence short", async () => {
    renderZone()

    fireEvent.click(screen.getByRole("button", { name: "Archive project…" }))
    expect(
      await screen.findByRole("heading", { name: "Archive Checkout?" })
    ).toBeInTheDocument()
    // Two lines beside the row's button at 768px is about 70 characters.
    for (const sentence of Object.values(said)) {
      expect(sentence.length).toBeLessThanOrEqual(70)
    }
  })
})
