import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
  normalizeTypedName,
} from "./danger-zone"

/**
 * The confirmation every danger-zone action goes through (scope 02 § Danger
 * zone rules): the consequence stated, never a single click, and the name
 * typed for an action that cannot be undone.
 */

function renderConfirm(
  overrides: Partial<Parameters<typeof DangerConfirm>[0]> = {}
) {
  const onConfirm = vi.fn(() => Promise.resolve())
  const props = {
    trigger: "Delete workspace…",
    title: "Delete Globex?",
    consequence: "Deletes Globex and everything in it.",
    typedName: "Globex",
    confirmLabel: "Delete workspace",
    pendingLabel: "Deleting…",
    pending: false,
    onConfirm,
    ...overrides,
  }
  render(
    <DangerZone>
      <DangerZoneRow
        title="Delete this workspace"
        consequence={props.consequence}
        action={<DangerConfirm {...props} />}
      />
    </DangerZone>
  )
  return props
}

async function open(trigger = "Delete workspace…") {
  fireEvent.click(screen.getByRole("button", { name: trigger }))
  return screen.findByRole("dialog")
}

describe("DangerConfirm", () => {
  it("states the consequence on the row and again in the dialog", async () => {
    renderConfirm()

    expect(
      screen.getByRole("region", { name: "Danger zone" })
    ).toHaveTextContent("Deletes Globex and everything in it.")
    const dialog = await open()
    expect(dialog).toHaveTextContent("Deletes Globex and everything in it.")
  })

  it("is never a single click: the trigger only opens the dialog", async () => {
    const props = renderConfirm()

    await open()

    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it("offers the action only once the name is typed exactly", async () => {
    const props = renderConfirm()
    await open()
    const confirm = screen.getByRole("button", { name: "Delete workspace" })
    // The name is set off in quotes, so a name with spaces reads as one.
    const input = screen.getByLabelText("Type “Globex” to confirm")

    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: "globex" } })
    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: "Globex " } })
    expect(confirm).toBeEnabled()

    fireEvent.click(confirm)
    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("accepts a phone's curly apostrophe in the name, and nothing looser", async () => {
    // Every sign-up's workspace is "<first name>'s workspace", and iOS smart
    // punctuation types the apostrophe as ’.
    renderConfirm({ typedName: "Ada's workspace", title: "Delete Ada's?" })
    await open()
    const confirm = screen.getByRole("button", { name: "Delete workspace" })
    const input = screen.getByLabelText(/to confirm/)

    expect(input).toHaveAttribute("autocapitalize", "none")
    expect(input).toHaveAttribute("autocorrect", "off")
    expect(input).toHaveAttribute("spellcheck", "false")

    fireEvent.change(input, { target: { value: "Ada’s workspace" } })
    expect(confirm).toBeEnabled()
    fireEvent.change(input, { target: { value: "ada’s workspace" } })
    expect(confirm).toBeDisabled()
    fireEvent.change(input, { target: { value: "Adas workspace" } })
    expect(confirm).toBeDisabled()
  })

  it("says it is working while the action runs, and cannot be dismissed", async () => {
    const props = {
      trigger: "Delete workspace…",
      title: "Delete Globex?",
      consequence: "Deletes Globex and everything in it.",
      typedName: "Globex",
      confirmLabel: "Delete workspace",
      pendingLabel: "Deleting…",
      onConfirm: vi.fn(() => Promise.resolve()),
    }
    const { rerender } = render(<DangerConfirm {...props} pending={false} />)
    const dialog = await open()

    rerender(<DangerConfirm {...props} pending />)

    const busy = within(dialog).getByRole("button", { name: "Deleting…" })
    expect(busy).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
    expect(dialog.querySelector("form")).toHaveAttribute("aria-busy", "true")
  })

  it("closes once the action lands and nothing is pending", async () => {
    const props = renderConfirm()
    const dialog = await open()
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Globex" },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete workspace" })
    )

    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("holds the dialog, saying it is working, while the caller still reports it pending after the action lands", async () => {
    let land: () => void = () => {}
    const props = {
      trigger: "Delete workspace…",
      title: "Delete Globex?",
      consequence: "Deletes Globex and everything in it.",
      typedName: "Globex",
      confirmLabel: "Delete workspace",
      pendingLabel: "Deleting…",
      onConfirm: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            land = resolve
          })
      ),
    }
    const { rerender } = render(<DangerConfirm {...props} pending={false} />)
    const dialog = await open()
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Globex" },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete workspace" })
    )
    rerender(<DangerConfirm {...props} pending />)

    // The request is done; the caller is still on its way to the next page.
    await act(async () => land())

    expect(screen.getByRole("dialog")).toBe(dialog)
    expect(
      within(dialog).getByRole("button", { name: "Deleting…" })
    ).toBeDisabled()
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.getByRole("dialog")).toBe(dialog)

    // Once the caller stops reporting it, the dialog closes.
    rerender(<DangerConfirm {...props} pending={false} />)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  it("holds the action back while a choice it needs is open, the name typed or not", async () => {
    const props = renderConfirm({
      trigger: "Transfer ownership…",
      title: "Transfer Globex?",
      confirmLabel: "Transfer ownership",
      ready: false,
      children: <p>Pick the new owner</p>,
    })
    const dialog = await open("Transfer ownership…")

    expect(dialog).toHaveTextContent("Pick the new owner")
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Globex" },
    })
    const confirm = within(dialog).getByRole("button", {
      name: "Transfer ownership",
    })
    expect(confirm).toBeDisabled()
    fireEvent.click(confirm)
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it("asks for no name for an action that can be undone, and still confirms", async () => {
    const props = renderConfirm({
      trigger: "Archive…",
      variant: "outline",
      typedName: undefined,
      confirmLabel: "Archive project",
    })
    await open("Archive…")

    expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Archive project" }))

    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledTimes(1))
  })

  it("stays open with the failure announced when the action is refused", async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error("refused")))
    const { rerender } = render(
      <DangerConfirm
        trigger="Archive…"
        variant="outline"
        title="Archive Checkout?"
        consequence="Takes Checkout out of the list."
        confirmLabel="Archive project"
        pendingLabel="Archiving…"
        pending={false}
        onConfirm={onConfirm}
      />
    )
    await open("Archive…")
    fireEvent.click(screen.getByRole("button", { name: "Archive project" }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalled())

    rerender(
      <DangerConfirm
        trigger="Archive…"
        variant="outline"
        title="Archive Checkout?"
        consequence="Takes Checkout out of the list."
        confirmLabel="Archive project"
        pendingLabel="Archiving…"
        pending={false}
        failure="Only an admin or the owner can archive a project."
        onConfirm={onConfirm}
      />
    )

    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Only an admin or the owner can archive a project."
    )
  })

  it("shows a notice that carries its own alert as it is, in place of the failure", async () => {
    renderConfirm({
      typedName: undefined,
      failure: "The Free plan includes 2 active projects.",
      notice: (
        <div role="alert" data-slot="notice">
          <p>Project limit reached</p>
        </div>
      ),
    })
    const dialog = await open()

    const [alert, ...others] = within(dialog).getAllByRole("alert")
    expect(others).toHaveLength(0)
    expect(alert).toHaveAttribute("data-slot", "notice")
    expect(alert!.closest("p")).toBeNull()
  })

  it("leaves a disabled trigger closed", () => {
    renderConfirm({ disabled: true })

    expect(
      screen.getByRole("button", { name: "Delete workspace…" })
    ).toBeDisabled()
  })
})

describe("normalizeTypedName", () => {
  it("evens out spaces, curly quotes and Unicode form, and nothing else", () => {
    expect(normalizeTypedName("  Ada\u2019s workspace ")).toBe(
      "Ada's workspace"
    )
    expect(normalizeTypedName("\u201CGlobex\u201D")).toBe('"Globex"')
    // "é" typed as e + combining accent is the same name as the precomposed é.
    expect(normalizeTypedName("Caf\u0065\u0301")).toBe("Caf\u00e9")
    expect(normalizeTypedName("GLOBEX")).not.toBe(normalizeTypedName("Globex"))
  })
})
