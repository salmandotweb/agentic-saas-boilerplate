import type { Message } from "@acme/shared/schemas"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  CHAT_VIEWER_ID,
  chatPeopleFixture,
  completedReplyFixture,
  failedReplyFixture,
  failedToolReplyFixture,
  finishedToolStreamFixture,
  lostStreamFixture,
  queuedReplyFixture,
  reconnectingStreamFixture,
  runningToolStreamFixture,
  stoppedReplyFixture,
  streamingFixture,
  streamingReplyFixture,
  teammateMessageFixture,
  userMessageFixture,
} from "../fixtures"
import { Transcript } from "./transcript"

/**
 * A conversation's messages (scope 11): each under its author, a reply's
 * text plain with its line breaks, a tool call a row that opens to what it
 * was asked, the reply being written from its stream, and what a failed or
 * stopped reply says and offers.
 */

function renderTranscript(
  messages: readonly Message[],
  overrides: Partial<Parameters<typeof Transcript>[0]> = {}
) {
  const onRetry = vi.fn()
  const onReconnect = vi.fn()
  render(
    <Transcript
      messages={messages}
      people={chatPeopleFixture}
      viewerId={CHAT_VIEWER_ID}
      canChat
      onRetry={onRetry}
      onReconnect={onReconnect}
      {...overrides}
    />
  )
  return { onRetry, onReconnect }
}

const items = () =>
  within(screen.getByRole("list", { name: "Messages" })).getAllByRole(
    "listitem"
  )

/** The one reply of a transcript that has one. */
function reply(): HTMLElement {
  const found = items().find(
    (item) => item.getAttribute("data-role") === "assistant"
  )
  if (!found) throw new Error("No reply")
  return found
}

const slot = (within_: HTMLElement, name: string) =>
  within_.querySelector<HTMLElement>(`[data-slot="${name}"]`)

describe("Transcript", () => {
  it("shows the messages in the order it is given, each under its author", () => {
    renderTranscript([
      userMessageFixture,
      completedReplyFixture,
      teammateMessageFixture,
    ])

    expect(items().map((item) => item.getAttribute("data-role"))).toEqual([
      "user",
      "assistant",
      "user",
    ])
    const [mine, answer, theirs] = items() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    expect(within(mine).getByText("You")).toBeVisible()
    expect(
      within(mine).getByText("Which projects are still active?")
    ).toBeVisible()
    expect(within(answer).getByText("Assistant")).toBeVisible()
    expect(within(answer).getByText("Claude Opus 5.6")).toBeVisible()
    expect(within(theirs).getByText("Sam Reyes")).toBeVisible()
  })

  it("names a message's author a former member once they have left", () => {
    renderTranscript([{ ...userMessageFixture, created_by: null }])
    expect(screen.getByText("A former member")).toBeVisible()
  })

  it("keeps a message's and a reply's line breaks, as plain text", () => {
    renderTranscript([teammateMessageFixture, completedReplyFixture])

    const [message] = items() as [HTMLElement]
    const text = within(message).getByText(/And which of them/)
    expect(text.textContent).toBe(
      "Thanks.\nAnd which of them did we archive in May?"
    )
    expect(text.className).toContain("whitespace-pre-wrap")

    const texts = reply().querySelectorAll('[data-slot="reply-text"]')
    expect(Array.from(texts, (each) => each.textContent)).toEqual([
      "Let me check your projects.",
      "Three projects are active:\nApollo, Billing revamp and Website.",
    ])
    expect(texts[1]?.className).toContain("whitespace-pre-wrap")
  })

  it("says when a message was sent and when its reply finished", () => {
    renderTranscript([userMessageFixture, completedReplyFixture])

    const [message, answer] = items() as [HTMLElement, HTMLElement]
    expect(message.querySelector("time")).toHaveAttribute(
      "datetime",
      userMessageFixture.created_at
    )
    expect(answer.querySelector("time")).toHaveAttribute(
      "datetime",
      completedReplyFixture.completed_at
    )
  })

  it("marks a finished reply at rest: no caret, no progress, nothing to try again", () => {
    renderTranscript([userMessageFixture, completedReplyFixture])

    expect(reply()).toHaveAttribute("data-state", "completed")
    expect(reply()).toHaveAttribute("aria-busy", "false")
    expect(slot(reply(), "reply-caret")).toBeNull()
    expect(slot(reply(), "reply-progress")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("a tool call", () => {
  it("is a row between the reply's lines: what was looked up and how it went", () => {
    renderTranscript([userMessageFixture, completedReplyFixture])

    const call = slot(reply(), "tool-call")!
    expect(call).toHaveAttribute("data-state", "succeeded")
    const row = within(call).getByRole("button", {
      name: "Looked up projects Found 3 projects",
    })
    expect(row).toHaveAttribute("aria-expanded", "false")
    // Its place is the model's order: after the first line, before the answer.
    expect(
      Array.from(reply().children, (child) => child.getAttribute("data-slot"))
    ).toEqual([null, "reply-text", "tool-call", "reply-text"])
  })

  it("opens to what the assistant asked for, and closes again", () => {
    renderTranscript([userMessageFixture, completedReplyFixture])
    const call = slot(reply(), "tool-call")!
    const row = within(call).getByRole("button")
    expect(slot(call, "tool-call-input")).toBeNull()

    fireEvent.click(row)
    expect(row).toHaveAttribute("aria-expanded", "true")
    const input = slot(call, "tool-call-input")!
    expect(row).toHaveAttribute("aria-controls", input.id)
    expect(
      within(input).getByText("What the assistant asked for")
    ).toBeVisible()
    expect(JSON.parse(input.querySelector("pre")!.textContent ?? "")).toEqual({
      state: "active",
      limit: 20,
    })

    fireEvent.click(row)
    expect(row).toHaveAttribute("aria-expanded", "false")
    expect(row).not.toHaveAttribute("aria-controls")
    expect(slot(call, "tool-call-input")).toBeNull()
  })

  it("says it is working while the tool runs", () => {
    renderTranscript([userMessageFixture, streamingReplyFixture], {
      stream: runningToolStreamFixture,
    })

    const call = slot(reply(), "tool-call")!
    expect(call).toHaveAttribute("data-state", "running")
    expect(
      within(call).getByRole("button", { name: "Looked up projects Working…" })
    ).toBeVisible()
    // The row is the progress: no second line says the same.
    expect(slot(reply(), "reply-progress")).toBeNull()
  })

  it("says why it failed, in the tool's own sentence", () => {
    renderTranscript([userMessageFixture, failedToolReplyFixture])

    const call = slot(reply(), "tool-call")!
    expect(call).toHaveAttribute("data-state", "failed")
    expect(
      within(call).getByRole("button", {
        name: "Looked up projects The projects could not be read",
      })
    ).toBeVisible()
  })
})

describe("a reply being written", () => {
  it("waits in the reply's place before anything is written", () => {
    renderTranscript([userMessageFixture, queuedReplyFixture])

    expect(reply()).toHaveAttribute("data-state", "queued")
    expect(reply()).toHaveAttribute("aria-busy", "true")
    const progress = within(reply()).getByRole("status")
    expect(progress).toHaveTextContent("Waiting for the reply…")
    expect(slot(reply(), "reply-text")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("shows what its stream has delivered, with a caret after the last word", () => {
    renderTranscript([userMessageFixture, streamingReplyFixture], {
      stream: streamingFixture,
    })

    expect(reply()).toHaveAttribute("aria-busy", "true")
    const text = slot(reply(), "reply-text")!
    expect(text.textContent).toBe("Three projects are active:\nApollo, Billing")
    expect(slot(text, "reply-caret")).toHaveAttribute("aria-hidden", "true")
    expect(slot(reply(), "reply-progress")).toBeNull()
  })

  it("says it is still writing once a tool call has finished and the answer is to come", () => {
    renderTranscript([userMessageFixture, streamingReplyFixture], {
      stream: finishedToolStreamFixture,
    })

    expect(slot(reply(), "reply-progress")).toHaveTextContent("Writing…")
    // The caret belongs after the last word, and the last part is the row.
    expect(slot(reply(), "reply-caret")).toBeNull()
  })

  it("ignores a stream that is another reply's", () => {
    renderTranscript([userMessageFixture, queuedReplyFixture], {
      stream: streamingFixture,
    })

    expect(slot(reply(), "reply-text")).toBeNull()
    expect(slot(reply(), "reply-progress")).toHaveTextContent(
      "Waiting for the reply…"
    )
  })

  it("says quietly that it is reconnecting, keeping what was written", () => {
    renderTranscript([userMessageFixture, streamingReplyFixture], {
      stream: reconnectingStreamFixture,
    })

    expect(slot(reply(), "stream-reconnecting")).toHaveTextContent(
      "Reconnecting to the reply…"
    )
    expect(slot(reply(), "stream-reconnecting")).toHaveAttribute(
      "role",
      "status"
    )
    expect(slot(reply(), "reply-text")?.textContent).toContain("Three projects")
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says the connection was lost once the stream gave up, and reconnects on request", () => {
    const { onReconnect } = renderTranscript(
      [userMessageFixture, streamingReplyFixture],
      { stream: lostStreamFixture }
    )

    const lost = screen.getByRole("alert")
    expect(lost).toHaveTextContent("We lost the connection to this reply.")
    expect(slot(reply(), "reply-text")?.textContent).toContain("Three projects")
    fireEvent.click(within(lost).getByRole("button", { name: "Reconnect" }))
    expect(onReconnect).toHaveBeenCalledOnce()
  })

  it("says nothing of a stream once the reply has settled", () => {
    renderTranscript([userMessageFixture, completedReplyFixture], {
      stream: { ...lostStreamFixture, replyId: completedReplyFixture.id },
    })

    expect(screen.queryByRole("alert")).toBeNull()
    expect(slot(reply(), "reply-caret")).toBeNull()
  })
})

describe("a reply that failed or was stopped", () => {
  it("says why it failed, in its own place, and offers to try again", () => {
    const { onRetry } = renderTranscript([
      userMessageFixture,
      failedReplyFixture,
    ])

    expect(reply()).toHaveAttribute("data-state", "failed")
    expect(within(reply()).getByRole("alert")).toHaveTextContent(
      failedReplyFixture.failure!
    )
    fireEvent.click(within(reply()).getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(failedReplyFixture.id)
  })

  it("says so when the API gave no reason", () => {
    renderTranscript([
      userMessageFixture,
      { ...failedReplyFixture, failure: null },
    ])
    expect(within(reply()).getByRole("alert")).toHaveTextContent(
      "The reply could not be written."
    )
  })

  it("says a stopped reply was stopped, keeps what was written and offers to try again", () => {
    const { onRetry } = renderTranscript([
      userMessageFixture,
      stoppedReplyFixture,
    ])

    expect(reply()).toHaveAttribute("data-state", "cancelled")
    expect(slot(reply(), "reply-text")).toHaveTextContent(
      "Three projects are active: Apollo,"
    )
    expect(slot(reply(), "reply-stopped")).toHaveTextContent(
      "This reply was stopped."
    )
    // Stopping is what the reader asked for, not a failure.
    expect(screen.queryByRole("alert")).toBeNull()
    expect(slot(reply(), "reply-caret")).toBeNull()
    fireEvent.click(within(reply()).getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(stoppedReplyFixture.id)
  })

  it("holds Try again while the retry is on its way", () => {
    const { onRetry } = renderTranscript(
      [userMessageFixture, failedReplyFixture],
      { retrying: true }
    )

    const trying = screen.getByRole("button", { name: "Trying again…" })
    expect(trying).toBeDisabled()
    fireEvent.click(trying)
    expect(onRetry).not.toHaveBeenCalled()
  })

  it("offers Try again only on the conversation's last reply", () => {
    renderTranscript([
      userMessageFixture,
      failedReplyFixture,
      teammateMessageFixture,
      { ...stoppedReplyFixture, reply_to: teammateMessageFixture.id },
    ])

    const [, earlier, , last] = items() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ]
    expect(
      within(earlier).queryByRole("button", { name: "Try again" })
    ).toBeNull()
    // It still says why it failed.
    expect(within(earlier).getByRole("alert")).toBeVisible()
    expect(
      within(last).getByRole("button", { name: "Try again" })
    ).toBeVisible()
  })

  it("offers a viewer nothing to try again, and still says what happened", () => {
    renderTranscript([userMessageFixture, failedReplyFixture], {
      canChat: false,
    })

    expect(within(reply()).getByRole("alert")).toHaveTextContent(
      failedReplyFixture.failure!
    )
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })
})
