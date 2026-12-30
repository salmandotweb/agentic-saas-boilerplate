import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  CHAT_VIEWER_ID,
  chatPeopleFixture,
  conversationFixture,
  teammateConversationFixture,
  untitledConversationFixture,
} from "../fixtures"
import {
  ConversationHeader,
  DELETE_CONSEQUENCE,
  type DeleteWrite,
  type RenameWrite,
} from "./conversation-header"

/**
 * The top of a conversation's page (scope 11): its title, who started it
 * and when, and — for `member` and above — the rename and the delete, each
 * behind a dialog. A delete asks for the conversation's name, since nothing
 * brings its messages back.
 */

const IDLE: RenameWrite = { status: "idle", titleError: null, failure: null }
const AT_REST: DeleteWrite = { pending: false, failure: null }

function renderHeader(
  overrides: Partial<Parameters<typeof ConversationHeader>[0]> = {}
) {
  const onRename = vi.fn(() => Promise.resolve())
  const onDelete = vi.fn(() => Promise.resolve())
  const onDismiss = vi.fn()
  const props = {
    conversation: conversationFixture,
    people: chatPeopleFixture,
    viewerId: CHAT_VIEWER_ID,
    canChat: true,
    rename: IDLE,
    remove: AT_REST,
    onRename,
    onDelete,
    onDismiss,
    ...overrides,
  }
  const view = render(<ConversationHeader {...props} />)
  return {
    props,
    rerender: (next: Partial<typeof props>) =>
      view.rerender(<ConversationHeader {...props} {...next} />),
  }
}

async function open(trigger: string) {
  fireEvent.click(screen.getByRole("button", { name: trigger }))
  return screen.findByRole("dialog")
}

describe("ConversationHeader", () => {
  it("heads the page with the title, who started the conversation and when", () => {
    renderHeader()

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Which projects are still active?",
      })
    ).toBeVisible()
    const line = document.querySelector('[data-slot="page-header-description"]')
    expect(line?.textContent).toMatch(/^Started by you · /)
    expect(line?.querySelector("time")).toHaveAttribute(
      "datetime",
      conversationFixture.created_at
    )
  })

  it("calls a conversation with no title yet a new conversation", () => {
    renderHeader({ conversation: untitledConversationFixture })
    expect(
      screen.getByRole("heading", { level: 1, name: "New conversation" })
    ).toBeVisible()
  })

  it("names a teammate who started it", () => {
    renderHeader({ conversation: teammateConversationFixture })
    expect(
      document.querySelector('[data-slot="page-header-description"]')
        ?.textContent
    ).toMatch(/^Started by Sam Reyes · /)
  })

  it("offers a viewer neither action", () => {
    renderHeader({ canChat: false })

    expect(screen.queryByRole("button")).toBeNull()
    expect(
      screen.getByRole("heading", { name: "Which projects are still active?" })
    ).toBeVisible()
  })

  it("draws neither action in the brand colour", () => {
    renderHeader()
    for (const button of screen.getAllByRole("button")) {
      expect(button.className).not.toMatch(/highlight/)
    }
  })
})

describe("renaming a conversation", () => {
  it("starts from the title as it stands, and saves the new one without the space around it", async () => {
    const { props } = renderHeader()
    const dialog = await open("Rename")

    expect(dialog).toHaveTextContent("Rename conversation")
    expect(dialog).toHaveTextContent(
      "Everyone in the workspace sees this title in the list."
    )
    const title = within(dialog).getByLabelText("Title")
    expect(title).toHaveValue("Which projects are still active?")

    fireEvent.change(title, { target: { value: "  Active projects " } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save title" }))

    await waitFor(() =>
      expect(props.onRename).toHaveBeenCalledExactlyOnceWith({
        title: "Active projects",
      })
    )
    // Saved: the dialog closes.
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("starts empty for a conversation with no title yet", async () => {
    renderHeader({ conversation: untitledConversationFixture })
    const dialog = await open("Rename")
    expect(within(dialog).getByLabelText("Title")).toHaveValue("")
  })

  it("refuses an empty title before anything is sent, in the API's words", async () => {
    const { props } = renderHeader()
    const dialog = await open("Rename")
    const title = within(dialog).getByLabelText("Title")

    fireEvent.change(title, { target: { value: "   " } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save title" }))

    expect(title).toHaveAttribute("aria-invalid", "true")
    expect(title).toHaveAccessibleDescription("Give the conversation a title.")
    expect(props.onRename).not.toHaveBeenCalled()

    // Typing clears the refusal it answered.
    fireEvent.change(title, { target: { value: "Active projects" } })
    expect(title).not.toHaveAttribute("aria-invalid")
  })

  it("holds still while the title is being saved, and cannot be dismissed", async () => {
    const { rerender, props } = renderHeader()
    const dialog = await open("Rename")

    rerender({ rename: { ...IDLE, status: "saving" } })

    expect(
      within(dialog).getByRole("button", { name: "Saving…" })
    ).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
    expect(within(dialog).getByLabelText("Title")).toBeDisabled()
    expect(dialog.querySelector("form")).toHaveAttribute("aria-busy", "true")
    fireEvent.submit(dialog.querySelector("form")!)
    expect(props.onRename).not.toHaveBeenCalled()
  })

  it("stays open when the rename is refused, saying why where it belongs", async () => {
    const onRename = vi.fn(() => Promise.reject(new Error("refused")))
    const { rerender } = renderHeader({ onRename })
    const dialog = await open("Rename")
    fireEvent.click(within(dialog).getByRole("button", { name: "Save title" }))
    await waitFor(() => expect(onRename).toHaveBeenCalledOnce())

    // The API's sentence about the title goes under it.
    rerender({
      onRename,
      rename: {
        ...IDLE,
        titleError: "Keep the title under 120 characters.",
      },
    })
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(within(dialog).getByLabelText("Title")).toHaveAccessibleDescription(
      "Keep the title under 120 characters."
    )

    // Anything else goes above the buttons.
    rerender({
      onRename,
      rename: {
        ...IDLE,
        failure:
          "We could not reach Acme. Check your connection and try again.",
      },
    })
    expect(
      within(dialog).getByText(
        "We could not reach Acme. Check your connection and try again."
      )
    ).toHaveAttribute("data-slot", "form-failure")
  })

  it("forgets what was typed and the failure it showed when it is cancelled", async () => {
    const { props } = renderHeader()
    const dialog = await open("Rename")
    fireEvent.change(within(dialog).getByLabelText("Title"), {
      target: { value: "Something else" },
    })

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(props.onDismiss).toHaveBeenCalledOnce()
    expect(props.onRename).not.toHaveBeenCalled()

    const reopened = await open("Rename")
    expect(within(reopened).getByLabelText("Title")).toHaveValue(
      "Which projects are still active?"
    )
  })
})

describe("deleting a conversation", () => {
  it("is never one click: it states what goes, and asks for the conversation's name", async () => {
    const { props } = renderHeader()
    const dialog = await open("Delete conversation…")

    expect(dialog).toHaveTextContent("Delete this conversation?")
    expect(dialog).toHaveTextContent(DELETE_CONSEQUENCE)
    expect(props.onDelete).not.toHaveBeenCalled()

    const confirm = within(dialog).getByRole("button", {
      name: "Delete conversation",
    })
    expect(confirm).toBeDisabled()
    fireEvent.change(
      within(dialog).getByLabelText(
        "Type “Which projects are still active?” to confirm"
      ),
      { target: { value: "Which projects are still active?" } }
    )
    expect(confirm).toBeEnabled()

    fireEvent.click(confirm)
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledOnce())
    // Deleted, and nothing pending: the dialog closes.
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })

  it("asks for a cut title without the ellipsis a keyboard has no key for", async () => {
    renderHeader({ conversation: teammateConversationFixture })
    const dialog = await open("Delete conversation…")

    const name = within(dialog).getByLabelText(
      "Type “Draft the release notes for the September launch and keep them” to confirm"
    )
    fireEvent.change(name, {
      target: {
        value: "Draft the release notes for the September launch and keep them",
      },
    })
    expect(
      within(dialog).getByRole("button", { name: "Delete conversation" })
    ).toBeEnabled()
  })

  it("asks for the placeholder name of a conversation with no title yet", async () => {
    renderHeader({ conversation: untitledConversationFixture })
    const dialog = await open("Delete conversation…")
    expect(
      within(dialog).getByLabelText("Type “New conversation” to confirm")
    ).toBeVisible()
  })

  it("says it is deleting until the page has moved on", async () => {
    const { rerender } = renderHeader()
    const dialog = await open("Delete conversation…")

    rerender({ remove: { pending: true, failure: null } })

    expect(
      within(dialog).getByRole("button", { name: "Deleting…" })
    ).toBeDisabled()
    expect(
      within(dialog).getByRole("button", { name: "Cancel" })
    ).toBeDisabled()
  })

  it("says why a delete was refused, in the dialog", async () => {
    const refusal =
      "A reply is still being written. Stop it or wait, then delete the conversation."
    const { rerender } = renderHeader()
    const dialog = await open("Delete conversation…")

    rerender({ remove: { pending: false, failure: refusal } })

    expect(within(dialog).getByRole("alert")).toHaveTextContent(refusal)
  })

  it("forgets the failure it showed when it is closed", async () => {
    const { props } = renderHeader()
    const dialog = await open("Delete conversation…")

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(props.onDismiss).toHaveBeenCalledOnce()
  })
})
