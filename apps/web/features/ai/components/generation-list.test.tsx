import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  aiGenerationFixtures,
  failedGenerationFixture,
  queuedGenerationFixture,
  runningGenerationFixture,
  succeededGenerationFixture,
} from "../fixtures"
import { GenerationList } from "./generation-list"

/**
 * The generations (scope 07): newest first, each with its state, its model
 * and when it was asked; the answer with its line breaks, or why it failed;
 * the tokens it used; a pending one busy until it settles. Empty, failed and
 * older-page states as the list reads them.
 */

function renderList(
  overrides: Partial<Parameters<typeof GenerationList>[0]> = {}
) {
  const onRetry = vi.fn()
  const onLoadMore = vi.fn()
  const { container } = render(
    <GenerationList
      generations={aiGenerationFixtures}
      status="ready"
      canGenerate
      onRetry={onRetry}
      onLoadMore={onLoadMore}
      {...overrides}
    />
  )
  return { container, onRetry, onLoadMore }
}

function item(container: HTMLElement, id: string): HTMLElement {
  const found = Array.from(
    container.querySelectorAll<HTMLElement>('[data-slot="generation"]')
  ).find((element) =>
    element.textContent?.includes(
      aiGenerationFixtures.find((generation) => generation.id === id)!.prompt
    )
  )
  if (!found) throw new Error(`No generation ${id}`)
  return found
}

describe("GenerationList", () => {
  it("lists the generations in the order it is given, newest first, each with its state and model", () => {
    const { container } = renderList()

    const items = within(screen.getByRole("list")).getAllByRole("listitem")
    expect(items.map((each) => each.getAttribute("data-state"))).toEqual(
      aiGenerationFixtures.map((generation) => generation.state)
    )
    expect(
      within(item(container, succeededGenerationFixture.id)).getByText(
        "Succeeded"
      )
    ).toBeVisible()
    expect(
      within(item(container, succeededGenerationFixture.id)).getByText(
        "Claude Opus 5.6"
      )
    ).toBeVisible()
    expect(
      within(item(container, queuedGenerationFixture.id)).getByText("Queued")
    ).toBeVisible()
    expect(
      within(item(container, failedGenerationFixture.id)).getByText("Failed")
    ).toBeVisible()
  })

  it("keeps an answer's line breaks, with the tokens it used", () => {
    const { container } = renderList()
    const done = item(container, succeededGenerationFixture.id)

    const output = done.querySelector('[data-slot="generation-output"]')!
    expect(output.textContent).toBe(succeededGenerationFixture.output)
    expect(output.textContent).toContain("\n")
    expect(output.className).toContain("whitespace-pre-wrap")
    expect(
      done.querySelector('[data-slot="generation-tokens"]')?.textContent
    ).toBe("Tokens 1.24K in · 38 out")
  })

  it("says why a generation failed, with no answer and no tokens", () => {
    const { container } = renderList()
    const failed = item(container, failedGenerationFixture.id)

    expect(
      within(failed).getByText(failedGenerationFixture.failure!)
    ).toBeVisible()
    expect(failed.querySelector('[data-slot="generation-output"]')).toBeNull()
    expect(failed.querySelector('[data-slot="generation-tokens"]')).toBeNull()
  })

  it("marks a pending generation busy, saying what it waits for", () => {
    const { container } = renderList()

    const queued = item(container, queuedGenerationFixture.id)
    expect(queued).toHaveAttribute("aria-busy", "true")
    expect(
      within(queued).getByText("Waiting for the model to start.")
    ).toBeVisible()
    const running = item(container, runningGenerationFixture.id)
    expect(running).toHaveAttribute("aria-busy", "true")
    expect(
      within(running).getByText("The model is writing its answer.")
    ).toBeVisible()
    expect(item(container, succeededGenerationFixture.id)).toHaveAttribute(
      "aria-busy",
      "false"
    )
  })

  it("loads older generations on request, and offers nothing when there are none", () => {
    const { onLoadMore } = renderList({ hasMore: true })

    fireEvent.click(
      screen.getByRole("button", { name: "Show older generations" })
    )
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it("offers no older generations past the last page", () => {
    renderList({ hasMore: false })
    expect(
      screen.queryByRole("button", { name: "Show older generations" })
    ).toBeNull()
  })

  it("holds still while older ones load, and says when they did not", () => {
    const { onLoadMore } = renderList({
      hasMore: true,
      moreFailure:
        "We could not reach Acme. Check your connection and try again.",
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "We could not reach Acme. Check your connection and try again."
    )
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onLoadMore).toHaveBeenCalledOnce()
  })

  it("disables the button while the next page lands", () => {
    renderList({ hasMore: true, loadingMore: true })
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled()
  })

  it.each([
    [true, "Write a prompt above and the answer appears here."],
    [false, "Answers your team generates appear here."],
  ])(
    "says what belongs there when there is nothing yet (can generate: %s)",
    (canGenerate, sentence) => {
      renderList({ generations: [], status: "empty", canGenerate })

      expect(screen.getByText("No generations yet")).toBeVisible()
      expect(screen.getByText(sentence)).toBeVisible()
      expect(
        screen.getByRole("link", { name: "Read the guide" })
      ).toHaveAttribute("href", "/docs/concepts/ai-generation")
    }
  )

  it("says the list did not load, with its reference, and tries again", () => {
    const { onRetry } = renderList({
      generations: [],
      status: "failed",
      failure: { reference: "req_123", refusal: null },
    })

    const panel = screen.getByRole("alert")
    expect(panel).toHaveTextContent("Your generations did not load")
    expect(panel).toHaveTextContent("Reference req_123")
    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })
})
