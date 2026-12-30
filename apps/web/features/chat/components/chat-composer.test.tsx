import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { MODEL_REFUSED, modelLabel } from "@/features/ai/generations"

import { chatLimitFixture } from "../fixtures"
import {
  ChatComposer,
  ChatComposerReadOnly,
  type ComposerValues,
} from "./chat-composer"

/**
 * The composer (scope 11): a message checked against the API's own schema
 * before anything is sent, the model its reply runs on, and `Send` in
 * `primary` — never the brand, which is the top bar's `New project`. While
 * a reply is being written the action is `Stop`. Each refusal is said where
 * it belongs.
 */

const DRAFT: ComposerValues = {
  content: "Which projects are still active?",
  model: DEFAULT_MODEL_BINDING,
}

function renderComposer(
  overrides: Partial<Parameters<typeof ChatComposer>[0]> = {}
) {
  const onSubmit = vi.fn()
  const onChange = vi.fn()
  const onStop = vi.fn()
  render(
    <ChatComposer
      values={DRAFT}
      status="idle"
      onChange={onChange}
      onSubmit={onSubmit}
      onStop={onStop}
      {...overrides}
    />
  )
  return { onSubmit, onChange, onStop }
}

/** The composer with its values held, as the container holds them. */
function Held({ onSubmit }: { onSubmit: () => void }) {
  const [values, setValues] = useState<ComposerValues>({
    content: "",
    model: DEFAULT_MODEL_BINDING,
  })
  return (
    <ChatComposer
      values={values}
      status="idle"
      onChange={setValues}
      onSubmit={onSubmit}
    />
  )
}

const form = () => screen.getByRole("form", { name: "New message" })

/** Whether a control is held: the picker's trigger may say so with ARIA. */
function isHeld(control: HTMLElement): boolean {
  return control.matches(":disabled, [aria-disabled='true'], [data-disabled]")
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("ChatComposer", () => {
  it("sends the message, from Send in primary", () => {
    const { onSubmit } = renderComposer()

    const send = screen.getByRole("button", { name: "Send" })
    expect(send).toHaveAttribute("data-variant", "default")
    expect(send.className).not.toMatch(/highlight/)
    fireEvent.click(send)

    expect(onSubmit).toHaveBeenCalledWith({ content: DRAFT.content })
  })

  it("labels the message and the model, and counts the message against its limit", () => {
    renderComposer()

    expect(screen.getByLabelText("Message")).toHaveValue(DRAFT.content)
    expect(screen.getByLabelText("Message")).toHaveAccessibleDescription(
      "32 of 8,000 characters"
    )
    expect(screen.getByLabelText("Model")).toHaveTextContent(
      modelLabel(DEFAULT_MODEL_BINDING)
    )
  })

  it("sends the message without the space around it", () => {
    const { onSubmit } = renderComposer({
      values: { ...DRAFT, content: "  Which projects are active?\n" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    expect(onSubmit).toHaveBeenCalledWith({
      content: "Which projects are active?",
    })
  })

  it("refuses an empty or over-long message before anything is sent, in the API's words", () => {
    const onSubmit = vi.fn()
    render(<Held onSubmit={onSubmit} />)
    const message = screen.getByLabelText("Message")

    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(message).toHaveAttribute("aria-invalid", "true")
    expect(message).toHaveAccessibleDescription("Write a message.")

    // Typing clears the refusal it answered.
    fireEvent.change(message, { target: { value: "x".repeat(8_001) } })
    expect(message).not.toHaveAttribute("aria-invalid")
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(message).toHaveAccessibleDescription(
      "Keep the message under 8,000 characters."
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("sends on Enter, and adds a line on Shift+Enter or while a word is being composed", () => {
    const { onSubmit } = renderComposer()
    const message = screen.getByLabelText("Message")

    fireEvent.keyDown(message, { key: "Enter", shiftKey: true })
    fireEvent.keyDown(message, { key: "Enter", isComposing: true })
    fireEvent.keyDown(message, { key: "a" })
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.keyDown(message, { key: "Enter" })
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit).toHaveBeenCalledWith({ content: DRAFT.content })
  })

  it("leaves Enter to the keyboard where there is no Shift to hold", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(pointer: coarse)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    )
    const { onSubmit } = renderComposer()

    fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Enter" })
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it("hands each edit to the container, with the model as it stands", () => {
    const { onChange } = renderComposer()
    fireEvent.change(screen.getByLabelText("Message"), {
      target: { value: "Hello" },
    })
    expect(onChange).toHaveBeenCalledWith({ ...DRAFT, content: "Hello" })
  })

  it("holds still while the message is on its way", () => {
    const { onSubmit } = renderComposer({ status: "sending" })

    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled()
    expect(screen.getByLabelText("Message")).toBeDisabled()
    expect(isHeld(screen.getByLabelText("Model"))).toBe(true)
    expect(form()).toHaveAttribute("aria-busy", "true")
    fireEvent.submit(form())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("offers Stop in Send's place while a reply is being written, and keeps the draft open", () => {
    const { onSubmit, onStop } = renderComposer({ status: "replying" })

    expect(screen.queryByRole("button", { name: "Send" })).toBeNull()
    const stop = screen.getByRole("button", { name: "Stop" })
    expect(stop).toHaveAttribute("data-variant", "outline")
    fireEvent.click(stop)
    expect(onStop).toHaveBeenCalledOnce()

    // The next message can be written meanwhile; it is not sent.
    const message = screen.getByLabelText("Message")
    expect(message).toBeEnabled()
    fireEvent.keyDown(message, { key: "Enter" })
    fireEvent.submit(form())
    expect(onSubmit).not.toHaveBeenCalled()
    // The reply runs on the model it started with.
    expect(isHeld(screen.getByLabelText("Model"))).toBe(true)
  })

  it("says the reply is stopping once Stop was pressed", () => {
    const { onStop } = renderComposer({ status: "stopping" })

    const stopping = screen.getByRole("button", { name: "Stopping…" })
    expect(stopping).toBeDisabled()
    fireEvent.click(stopping)
    expect(onStop).not.toHaveBeenCalled()
    expect(form()).toHaveAttribute("aria-busy", "true")
  })

  it("sends nothing while the conversation's model is being changed", () => {
    const { onSubmit } = renderComposer({ savingModel: true })

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled()
    expect(isHeld(screen.getByLabelText("Model"))).toBe(true)
    fireEvent.submit(form())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("names a model the list no longer offers by its binding", () => {
    renderComposer({ values: { ...DRAFT, model: "anthropic:claude-2" } })
    expect(screen.getByLabelText("Model")).toHaveTextContent(
      "anthropic:claude-2"
    )
  })

  it("says the plan's monthly allowance beside Send, where the plan has one", () => {
    renderComposer({ monthlyLimit: 5_000 })
    const allowance = document.querySelector('[data-slot="chat-allowance"]')
    expect(allowance?.textContent?.replace(/\s+/g, " ")).toBe(
      "5,000 messages a month on your plan"
    )
  })

  it("says nothing of an allowance on a plan without one", () => {
    renderComposer({ monthlyLimit: null })
    expect(document.querySelector('[data-slot="chat-allowance"]')).toBeNull()
  })

  it("shows the month's allowance used as the plan limit, with when it starts again", () => {
    renderComposer({ planLimit: chatLimitFixture })

    const notice = screen.getByRole("alert")
    expect(within(notice).getByText("Monthly chat limit reached")).toBeVisible()
    expect(notice).toHaveTextContent("100 of 100 chat messages this month")
    expect(notice).toHaveTextContent("Pro lifts this limit.")
    expect(notice.textContent).toContain(
      "Your allowance starts again on the 1st of next month."
    )
  })

  it("explains a model this deployment cannot run", () => {
    renderComposer({ unavailableModel: "GPT-6.2 Sol" })

    const notice = screen.getByRole("alert")
    expect(notice).toHaveAttribute("data-slot", "provider-unavailable")
    expect(notice).toHaveTextContent("This model isn't available yet")
    expect(notice).toHaveTextContent(
      "GPT-6.2 Sol can't run here yet. Choose another model, or ask whoever runs Acme to add it."
    )
  })

  it("puts a refused message under its field, and any other failure above the button", () => {
    renderComposer({
      serverErrors: { content: "Keep the message under 8,000 characters." },
      failure: "We could not reach Acme. Check your connection and try again.",
    })

    expect(screen.getByLabelText("Message")).toHaveAccessibleDescription(
      "Keep the message under 8,000 characters."
    )
    expect(
      screen.getByText(
        "We could not reach Acme. Check your connection and try again."
      )
    ).toHaveAttribute("data-slot", "form-failure")
  })

  it("draws no notice area when nothing was refused", () => {
    renderComposer()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("a model the API refused", () => {
  it("marks the picker and says why under it, with Send still in place", () => {
    renderComposer({ serverErrors: { model: MODEL_REFUSED } })

    const picker = screen.getByLabelText("Model")
    expect(picker).toHaveAttribute("aria-invalid", "true")
    expect(picker).toHaveAccessibleDescription(MODEL_REFUSED)
    expect(screen.getByRole("alert")).toHaveTextContent(MODEL_REFUSED)
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled()
    // The message was not what was refused.
    expect(screen.getByLabelText("Message")).not.toHaveAttribute("aria-invalid")
  })

  it("leaves the picker unmarked and open when nothing refused it", () => {
    renderComposer()
    expect(screen.getByLabelText("Model")).not.toHaveAttribute("aria-invalid")
    expect(isHeld(screen.getByLabelText("Model"))).toBe(false)
  })
})

describe("ChatComposerReadOnly", () => {
  it("tells a viewer whom to ask to send a message", () => {
    render(<ChatComposerReadOnly />)
    expect(
      screen.getByText(/Your role can read conversations/).textContent
    ).toBe(
      "Your role can read conversations. Ask a member, an admin or the owner to send a message."
    )
  })
})
