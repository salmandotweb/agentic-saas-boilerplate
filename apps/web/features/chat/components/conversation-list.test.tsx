import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  CHAT_VIEWER_ID,
  chatPeopleFixture,
  conversationFixtures,
} from "../fixtures"
import { ConversationList } from "./conversation-list"

/**
 * The Workspace's conversations (scope 11): the most recently active first,
 * each with its title as a link to its transcript, who started it, its
 * model and when it was last active. Empty, failed and older-page states as
 * the list reads them.
 */

function renderList(
  overrides: Partial<Parameters<typeof ConversationList>[0]> = {}
) {
  const onRetry = vi.fn()
  const onLoadMore = vi.fn()
  const onCompose = vi.fn()
  const { container } = render(
    <ConversationList
      conversations={conversationFixtures}
      status="ready"
      people={chatPeopleFixture}
      viewerId={CHAT_VIEWER_ID}
      canChat
      onRetry={onRetry}
      onLoadMore={onLoadMore}
      onCompose={onCompose}
      {...overrides}
    />
  )
  return { container, onRetry, onLoadMore, onCompose }
}

const rows = () =>
  within(screen.getByRole("region", { name: "Conversations" })).getAllByRole(
    "listitem"
  )

describe("ConversationList", () => {
  it("lists the conversations in the order it is given, each title a link to its transcript", () => {
    renderList()

    expect(
      rows().map((row) => within(row).getByRole("link").textContent)
    ).toEqual([
      "Which projects are still active?",
      "Draft the release notes for the September launch and keep them…",
      "New conversation",
      "Onboarding checklist",
    ])
    expect(
      rows().map((row) => within(row).getByRole("link").getAttribute("href"))
    ).toEqual(
      conversationFixtures.map((conversation) => `/chat/${conversation.id}`)
    )
  })

  it("says who started each one and the model it runs on", () => {
    renderList()

    expect(rows().map((row) => row.querySelector("p")?.textContent)).toEqual([
      "Started by you · Claude Opus 5.6",
      "Started by Sam Reyes · Claude Sonnet 5.6",
      "Started by you · GPT-6.2 Sol",
      "Started by a former member · Claude Haiku 5.5",
    ])
  })

  it("says when each was last active, beside the link and never inside it", () => {
    renderList()

    for (const [index, row] of rows().entries()) {
      const time = row.querySelector("time")
      expect(time).toHaveAttribute(
        "datetime",
        conversationFixtures[index]?.updated_at
      )
      expect(time?.parentElement?.textContent).toMatch(/^Active /)
      expect(within(row).getByRole("link").contains(time)).toBe(false)
    }
  })

  it("loads older conversations on request", () => {
    const { onLoadMore } = renderList({ hasMore: true })

    fireEvent.click(
      screen.getByRole("button", { name: "Show older conversations" })
    )
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it("offers no older conversations past the last page", () => {
    renderList({ hasMore: false })
    expect(
      screen.queryByRole("button", { name: "Show older conversations" })
    ).toBeNull()
  })

  it("says when older ones did not load, keeps the ones shown and tries again", () => {
    const { onLoadMore } = renderList({
      hasMore: true,
      moreFailure:
        "We could not reach Acme. Check your connection and try again.",
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "We could not reach Acme. Check your connection and try again."
    )
    expect(rows()).toHaveLength(conversationFixtures.length)
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it("disables the button while the next page lands", () => {
    renderList({ hasMore: true, loadingMore: true })
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled()
  })

  it("says what chat is for when there is nothing yet, and sends a writer to the composer", () => {
    const { onCompose } = renderList({ conversations: [], status: "empty" })

    expect(screen.getByText("No conversations yet")).toBeVisible()
    expect(
      screen.getByText(
        "Ask about your workspace and its projects, and read the answer as it is written."
      )
    ).toBeVisible()
    const write = screen.getByRole("button", { name: "Write a message" })
    expect(write.className).not.toMatch(/highlight/)
    fireEvent.click(write)
    expect(onCompose).toHaveBeenCalledOnce()
    expect(
      screen.getByRole("link", { name: "Read the guide" })
    ).toHaveAttribute("href", "/docs/concepts/ai-chat")
  })

  it("tells a viewer what appears there, with the guide and no action they cannot take", () => {
    renderList({ conversations: [], status: "empty", canChat: false })

    expect(screen.getByText("No conversations yet")).toBeVisible()
    expect(
      screen.getByText(
        "Conversations your team has with the assistant appear here."
      )
    ).toBeVisible()
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.getByRole("link", { name: "Read the guide" })).toBeVisible()
  })

  it("says the list did not load, with its reference, and tries again", () => {
    const { onRetry } = renderList({
      conversations: [],
      status: "failed",
      failure: { reference: "req_123", refusal: null },
    })

    const panel = screen.getByRole("alert")
    expect(panel).toHaveTextContent("Your conversations did not load")
    expect(panel).toHaveTextContent("Reference req_123")
    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("never calls a failed read empty", () => {
    renderList({ conversations: [], status: "failed" })

    expect(screen.queryByText("No conversations yet")).toBeNull()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your conversations did not load"
    )
  })
})
