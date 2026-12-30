import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { generationLimitFixture } from "../fixtures"
import { MODEL_REFUSED } from "../generations"
import {
  ComposerReadOnly,
  type ComposerValues,
  GenerationComposer,
} from "./generation-composer"

/**
 * The composer (scope 07): a prompt checked against the API's own schema
 * before anything is sent, the model it runs on, and `Generate` in
 * `primary` — never the brand, which is the top bar's `New project`. Each
 * refusal is said where it belongs.
 */

const DRAFT: ComposerValues = {
  prompt: "Summarise this week's release notes.",
  model: DEFAULT_MODEL_BINDING,
}

function renderComposer(
  overrides: Partial<Parameters<typeof GenerationComposer>[0]> = {}
) {
  const onSubmit = vi.fn()
  const onChange = vi.fn()
  render(
    <GenerationComposer
      values={DRAFT}
      status="idle"
      onChange={onChange}
      onSubmit={onSubmit}
      {...overrides}
    />
  )
  return { onSubmit, onChange }
}

/** The composer with its values held, as the container holds them. */
function Held({ onSubmit }: { onSubmit: () => void }) {
  const [values, setValues] = useState<ComposerValues>({
    prompt: "",
    model: DEFAULT_MODEL_BINDING,
  })
  return (
    <GenerationComposer
      values={values}
      status="idle"
      onChange={setValues}
      onSubmit={onSubmit}
    />
  )
}

describe("GenerationComposer", () => {
  it("sends the prompt and the model, from Generate in primary", () => {
    const { onSubmit } = renderComposer()

    const generate = screen.getByRole("button", { name: "Generate" })
    expect(generate).toHaveAttribute("data-variant", "default")
    expect(generate.className).not.toMatch(/highlight/)
    fireEvent.click(generate)

    expect(onSubmit).toHaveBeenCalledWith({
      prompt: DRAFT.prompt,
      model: DEFAULT_MODEL_BINDING,
    })
  })

  it("labels the prompt and the model, and counts the prompt against its limit", () => {
    renderComposer()

    expect(screen.getByLabelText("Prompt")).toHaveValue(DRAFT.prompt)
    expect(screen.getByLabelText("Prompt")).toHaveAccessibleDescription(
      "36 of 4,000 characters"
    )
    expect(screen.getByLabelText("Model")).toHaveTextContent("Claude Opus 5.6")
  })

  it("refuses an empty or over-long prompt before anything is sent, in the API's words", () => {
    const onSubmit = vi.fn()
    render(<Held onSubmit={onSubmit} />)
    const prompt = screen.getByLabelText("Prompt")

    fireEvent.click(screen.getByRole("button", { name: "Generate" }))
    expect(onSubmit).not.toHaveBeenCalled()
    expect(prompt).toHaveAttribute("aria-invalid", "true")
    expect(prompt).toHaveAccessibleDescription("Write a prompt.")

    // Typing clears the refusal it answered.
    fireEvent.change(prompt, { target: { value: "x".repeat(4_001) } })
    expect(prompt).not.toHaveAttribute("aria-invalid")
    fireEvent.click(screen.getByRole("button", { name: "Generate" }))
    expect(prompt).toHaveAccessibleDescription(
      "Keep the prompt under 4,000 characters."
    )
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("holds still while the request is on its way", () => {
    const { onSubmit } = renderComposer({ status: "sending" })

    const starting = screen.getByRole("button", { name: "Starting…" })
    expect(starting).toBeDisabled()
    expect(screen.getByLabelText("Prompt")).toBeDisabled()
    expect(
      screen.getByRole("form", { name: "New generation" })
    ).toHaveAttribute("aria-busy", "true")
    fireEvent.submit(screen.getByRole("form", { name: "New generation" }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it("says the plan's monthly allowance beside Generate, where the plan has one", () => {
    renderComposer({ monthlyLimit: 2_000 })
    const allowance = document.querySelector(
      '[data-slot="generation-allowance"]'
    )
    expect(allowance?.textContent?.replace(/\s+/g, " ")).toBe(
      "2,000 generations a month on your plan"
    )
  })

  it("says nothing of an allowance on a plan without one", () => {
    renderComposer({ monthlyLimit: null })
    expect(
      document.querySelector('[data-slot="generation-allowance"]')
    ).toBeNull()
  })

  it("shows the month's allowance used as the plan limit, with when it starts again", () => {
    renderComposer({ planLimit: generationLimitFixture })

    const notice = screen.getByRole("alert")
    expect(within(notice).getByText("Monthly AI limit reached")).toBeVisible()
    expect(notice).toHaveTextContent("50 of 50 AI generations this month")
    expect(notice).toHaveTextContent("Pro lifts this limit.")
    expect(notice.textContent).toContain(
      "Your allowance starts again on the 1st of next month."
    )
  })

  it("explains a model this deployment cannot run", () => {
    renderComposer({ unavailableModel: "GPT-6.2 Sol" })

    const notice = screen.getByRole("alert")
    expect(notice).toHaveTextContent("This model isn't available yet")
    expect(notice).toHaveTextContent(
      "GPT-6.2 Sol can't run here yet. Choose another model, or ask whoever runs Acme to add it."
    )
  })

  it("puts a refused prompt under its field, and any other failure above the button", () => {
    renderComposer({
      serverErrors: { prompt: "Keep the prompt under 4,000 characters." },
      failure: "We could not reach Acme. Check your connection and try again.",
    })

    expect(screen.getByLabelText("Prompt")).toHaveAccessibleDescription(
      "Keep the prompt under 4,000 characters."
    )
    expect(
      screen.getByText(
        "We could not reach Acme. Check your connection and try again."
      )
    ).toHaveAttribute("data-slot", "form-failure")
  })
})

describe("a model the API refused", () => {
  it("marks the picker and says why under it, with Generate still in place", () => {
    renderComposer({ serverErrors: { model: MODEL_REFUSED } })

    const picker = screen.getByLabelText("Model")
    expect(picker).toHaveAttribute("aria-invalid", "true")
    expect(picker).toHaveAccessibleDescription(MODEL_REFUSED)
    expect(screen.getByRole("alert")).toHaveTextContent(MODEL_REFUSED)
    expect(screen.getByRole("button", { name: "Generate" })).toBeEnabled()
    // The prompt was not what was refused.
    expect(screen.getByLabelText("Prompt")).not.toHaveAttribute("aria-invalid")
  })

  it("leaves the picker unmarked when nothing refused it", () => {
    renderComposer()
    expect(screen.getByLabelText("Model")).not.toHaveAttribute("aria-invalid")
  })
})

describe("ComposerReadOnly", () => {
  it("tells a viewer whom to ask for a generation", () => {
    render(<ComposerReadOnly />)
    expect(screen.getByText(/Your role can read generations/).textContent).toBe(
      "Your role can read generations. Ask a member, an admin or the owner to generate one."
    )
  })
})
